<!-- Generated from the active "language-agnostic" entries of kanon/catalog in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Core Kanon: language-agnostic rules

The rules that hold in any language. Each is an entry of the catalog family named in its heading and keeps that ID, keyword and wording; some are worded in the terms of the language they came from. A project reads this file through its own language skill, or directly through `core-kanon`.

## PHP Core

- `PHP-055` A precondition **MUST NOT** be left as a comment ("caller must ensure"); a guard or a type enforces it. A precondition is something the caller must do, or must have made true, for the code to be correct; a comment that asks nothing of the caller, such as a note on why the keys of an object have their order, is not one. One form is allowed: a condition that no guard or type can check, such as whether a write on a remote server is idempotent, may be a comment at the place where the caller decides (the call site, or the option that opts in). At an option, the comment names the condition; at the call site it also says why it holds. In a language that cannot check who holds a lock, the called function may state that the caller holds it, when its name says so (Go: `removeLocked`). The shape of data from outside can be checked by parsing it, so it is not such a condition. A comment that states something a guard or a type could check stays forbidden. An inline `@var` in PHP that tells the analyzer a type is not a precondition and is not governed by this rule. It does not count as a check on data from outside (a decoded API response, for example); that data still has to be parsed.
- `PHP-056` Code **MUST NOT** swallow an exception: no empty `catch`, no catch that only logs and carries on, no catch-all (a `catch` of the language's base exception type, of everything throwable, or with no type) it cannot act on. One form is allowed: a `catch` around one operation whose body holds a comment that names the failure and says why nothing is lost. All of these hold: the `try` holds one call, or one read together with the parsing of its result; a call that itself does several steps with side effects does not count as one. Where the language can name a type in a `catch`, it names the expected one, never the base type. The failed work is optional: a payment, a saved change, a message to a person or a record in a batch is never dropped this way, and the caller is not told that it succeeded. A fallback the comment relies on is named. Returning a default or logging next to the comment is fine. "Ignore errors", "should not happen" and "not important" are not reasons. The form does not cover Go's `recover`. Every other `catch` that swallows an exception stays forbidden, and so does a catch-all wherever the language can name a type. In a language whose `catch` takes no type, the other conditions decide.
- `PHP-072` In a codebase being migrated, a new capability **MUST** be built as a new slice in a module folder in the target shape; code for it **MUST NOT** be added to legacy service classes, fat controllers, or a model that already carries unrelated responsibilities (no new feature method on the god model).
- `PHP-073` When the project has modules, the module boundary rules **MUST** be enforced by an automated architecture check that fails the build on a forbidden cross-module import; each permitted exception **MUST** be listed in that check's configuration. Where the rules for the project's framework or language say what a module is, they decide whether it has modules and where the boundary is. A plain PHP project has no such rules: it has modules when a file lists them (a README section, an architecture config or a module manifest), and folder names alone do not declare modules. The boundary in plain PHP: a module does not import another module's internal classes; it imports only the other module's public entry classes (those that other modules are meant to call) or contracts (interfaces and published event classes). In plain PHP the only exception to this boundary is the composition root, the bootstrap code that wires the modules; it may import from every module. Where the tool cannot be configured to tell a test's allowed import from a banned one, test files **MAY** be left out of the check, and review covers their imports.
- `PHP-074` In a codebase being migrated, replacing a legacy route or operation with a new slice **SHOULD** sit behind a feature flag that defaults to the legacy path, with one class (or route entry) that decides old or new, so that rolling back is a flag flip.
- `PHP-075` In a codebase being migrated, once a new slice carries 100% of traffic and is stable, the legacy path, its flag and the code only that path called **MUST** be deleted; a legacy route or method **MUST NOT** be kept alive 'just in case' after its replacement is live.
- `PHP-071` In a codebase being migrated, legacy code without tests **SHOULD** get characterization tests that pin its current behavior, including odd or buggy cases, before any of it is moved or restructured; the tests **SHOULD** stay green through the move.

## Types and Tests

- `TYPES-024` **Use data factories for mock data.** Name a mock type after the data it stands in for. **SHOULD**.
  - Why: an object with many fields built by hand in each test repeats the same literal, and every copy breaks when the type gains a field; a factory builds it in one place.
  - Source: Test Doubles - Mocks, Stubs, Fakes and Spies https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/test-doubles-mocks-stubs-fakes-and-spies
  - From: T14
- `TYPES-031` **Test names are present-tense behaviour statements without "should".** `renders the title`, not `should render the title`. **SHOULD**.
  - Why: a test named after the behaviour it checks reads as a line of the spec, and "should" adds a word to every name without adding meaning.
  - Source: Behavior-Driven Development https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/behavior-driven-development
  - From: T30
- `TYPES-037` **Do not commit `.env` files.** Add new variables to `.env.example`. **MUST**.
  - Why: a committed `.env` keeps its secrets in the history for good, and `.env.example` tells the next developer which variables to set.
  - From: T20

## UI, Accessibility and SEO

- `UI-021` **Every form control has a label, and the form works by keyboard alone.** In a combobox every action, including a trailing "Show more", is an option the arrow keys reach. The rule covers form controls only. A `label` element that is used as plain text is not a breach of this rule, although a lint tool may report it. A `span` avoids the report. **MUST**.
  - Why: a control without a label has no name for a screen reader, and an action the keyboard cannot reach is lost to keyboard users.
  - Check: lint `jsx-a11y/label-has-associated-control`. It reports a `label` without `htmlFor` in which it sees no control and no `{expression}`: one that is used as plain text (no breach of this rule), one whose control was forgotten, or one whose control it does not see, because that is a component or sits more than one element deep. It also reports a `label` without any text, such as `<label><input /></label>`, which gives the control no name. It does not report `<label>{t('name')}</label>`, or an `htmlFor` that matches no `id`, so a forgotten control there stays a review check.
  - From: U7

## Design Principles and Patterns

- `DESIGN-001` **Tools, not rules** Use a pattern when a specific pain shows up, not because it exists. A chain of types that carry the same fields (`RequestDto -> ServiceDto -> CommandDto`) is the over-engineering trap; one typed shape per boundary is enough. A reviewer does not ask for a new layer, class or abstraction without a named pain. **SHOULD**.
  - Why: a pattern pays for itself only when it removes a problem someone can name. Added before that, each layer is one more place every later change has to pass through, as when a builder wraps a constructor that takes three required values.
  - Source: Introduction - Tools, Not Rules https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/introduction-tools-not-rules
  - Source: Data Transfer Objects https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/data-transfer-objects
  - Source: CQRS: Separate Models for Reads and Writes https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/cqrs-separate-models-for-reads-and-writes
  - Source: Refactoring Legacy Code: The Course Capstone https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/refactoring-legacy-code
  - Source: SOLID Principles Explained With Real Code https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/solid
  - Source: The Builder Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-builder-pattern
  - Source: The Factory Design Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-factory-pattern
  - Source: The Repository Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-repository-pattern
  - From: P1
- `DESIGN-011` **Guard clauses: return early, keep the happy path flat** Check the bad case first and return or throw; do not nest the work inside `if` / `else`. This is about statements: a branch in a template or in returned markup, which shows one element or another, is not a nested statement, so this rule does not cover it. Statements inside a callback in the markup are still statements. **SHOULD**.
  - A condition with a negation inside a negation is named, as in DESIGN-003: a pure function or named constants, not a nested `!`.
  - Why: with the failure cases on the outside, every precondition has passed by the last line, so the happy path sits at the top indentation level and reads straight down.
  - Source: Guard Clauses and Defensive Programming https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/guard-clauses-and-defensive-programming
  - Source: Guard Clauses Beat Nested Ifs https://codyssey.dev/quick-tips/guard-clauses-beat-nested-ifs
  - From: P8
