# TypeScript: design principles

Design principles for TypeScript production code: pure functions that hold the rules, typed boundaries, honest dependencies, named errors, lookup tables and options objects.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Pure functions and typed boundaries

- `TSDESIGN-001` **Pure functions hold the rules, and callers ask the function (Tell, Don't Ask)** A rule about a piece of data ("is this card scheduled", "which cover image wins", "is this date range valid") lives in one pure function next to the type it is about. Callers call it with the inputs it needs and do not re-derive the condition from raw fields. **SHOULD**.
  - In TypeScript the object of the lesson is a module of functions beside the type. Services and pure functions are not banned.
  - Pure means no `Date.now()`, no `window` and no module state: everything arrives as an argument (TSDESIGN-007). A pure function is tested without rendering or starting a framework.
  - For instance, `isOverdue(invoice, now)` sits beside the invoice type and is covered by its own test file.
  - A condition with a negation inside a negation (`!isArchived && !(isDraft && !isOwner)`) becomes a named pure function or named constants, so a reader sees what it means without solving the logic.
  - A finding that a rule is repeated names the second copy by file and line. A condition that exists once is not a repeated rule.
  - Why: when every caller reads a field and branches on it, each place has its own copy of the rule, and the copies drift after enough unrelated changes. One function next to the data keeps one version, and a test covers it without any setup.
  - Source: Tell, Don't Ask https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/tell-dont-ask
  - Source: Tell, Don't Ask https://codyssey.dev/quick-tips/tell-dont-ask
  - Source: Anemic Domain Model vs Rich Domain Model https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/anemic-models-vs-rich-models
  - Source: The Specification Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-specification-pattern
  - Source: A Rich Model Beats an Anemic One https://codyssey.dev/quick-tips/a-rich-model-beats-an-anemic-one
  - From: DESIGN-003
- `TSDESIGN-002` **Return a new value; do not mutate inputs** Code that holds shared data returns a new value instead of mutating that data. It types array and object parameters `readonly T[]` or `Readonly<T>`, copies before it calls `sort`, `reverse`, `splice`, `push` or a `Date` setter (`toSorted()`, a spread, `new Date(date.getTime())`), and copies nested objects too, because `readonly` is shallow. This rule becomes MUST once a lint rule that catches in-place mutation is confirmed to exist and is turned on. **SHOULD**.
  - Why: a `sort` inside a helper reorders the array that every other reader of the same data shares, so a change made for one caller shows up in another. A `Date` setter changes the instance it is called on in the same way. `readonly` only blocks reassignment; it says nothing about the object a property points to.
  - Check: `readonly` parameter types make `.sort()` and `.push()` on them a `tsc` error. A `Date` is not covered by `readonly`, so the type check is not complete. Candidate checks: a guard-test regex for in-place array methods on a parameter and for `.setDate(`, `.setHours(`, `.setMonth(`, `.setFullYear(` and `.setTime(`, not yet tried. Oxlint lists `unicorn/no-array-sort` and `unicorn/no-array-reverse`. Tried: the two `unicorn` rules report a sorted or reversed array that is assigned or returned, and a bare `items.sort();` statement only with `allowExpressionStatement: false`.
  - Source: Immutable Objects https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/immutable-objects
  - Source: readonly Is Not Immutability https://codyssey.dev/quick-tips/readonly-is-not-immutability
  - From: DESIGN-004
- `TSDESIGN-003` **Convert untyped data to typed data once, at the boundary** The boundary is where data enters the code from outside. Data leaves it typed, in the shape the rest of the code wants, and nothing inside re-checks it. **SHOULD**.
  - The call that fetches the data is typed (TS-003) and unwraps any envelope there: callers receive the item or page, not `response.data.data`.
  - When the code needs a different shape than the one received, one mapper function does the conversion, named for its source (TSDESIGN-006). Callers receive the mapped shape.
  - Code inside the boundary does not use `?.` chains to cope with an uncertain shape, and does not `typeof`-check data the boundary already typed.
  - Why: once the data is typed at the edge, the rest of the code trusts its types and stops dealing with raw JSON. A check repeated in every caller hides which shape is the real one, and a rename at the source touches one mapper instead of every reader.
  - Source: Data Transfer Objects https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/data-transfer-objects
  - Source: Guard Clauses and Defensive Programming https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/guard-clauses-and-defensive-programming
  - Source: Input Validation vs Domain Validation: Where Each Belongs https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/input-validation-vs-domain-validation
  - Source: The Repository Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-repository-pattern
  - Source: Don't Return the Eloquent Model From a Handler https://codyssey.dev/quick-tips/dont-return-the-eloquent-model-from-a-handler
  - Source: Turn Decoded JSON Into a DTO at the Edge https://codyssey.dev/quick-tips/turn-decoded-json-into-a-dto-at-the-edge
  - Source: Your Laravel Code Needs More Objects https://codyssey.dev/insights/your-laravel-code-needs-more-objects
  - From: DESIGN-006
- `TSDESIGN-004` **Read at most two property levels into an object that came from outside** A function reads at most two property levels into an object that came from an external source: `order.customer.name` is fine, `order.customer.address.country.code` is not. A deeper value comes from a named field that a mapper produces (TSDESIGN-003), or from a selector function beside the type (`shippingCountryCode(order)`). Fluent builders, array method chains and config objects are exempt. **SHOULD**.
  - Why: each hop couples the caller to the shape of one more object on the path, so a change deep in the response breaks code that only wanted one value. Three hops or more is the smell the Law of Demeter names.
  - Check: review only. The review asks what sentence the chain is asking. A lint check comes only after its noise is measured on a real codebase.
  - Source: The Law of Demeter https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-law-of-demeter
  - Source: Stop Chaining Through Objects https://codyssey.dev/quick-tips/stop-chaining-through-objects
  - From: DESIGN-007
- `TSDESIGN-005` **Types that describe external data are data only (DTO)** A type that describes an external response is a plain `type`: named, typed fields, no methods, no validation. A rule about it is a function (TSDESIGN-001), not a method. **SHOULD**.
  - A value object (a type that refuses invalid values and has no identity) is worth adding only where a concept has real rules: a format, a constraint, a calculation or a comparison rule.
  - Why: a plain type survives JSON as it is, while a class instance loses its methods through JSON. The rules about the data stay in functions a test can call directly.
  - Source: Data Transfer Objects https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/data-transfer-objects
  - Source: Value Objects https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/value-objects
  - From: DESIGN-008
- `TSDESIGN-006` **Name a constructor for its source** A function that builds one shape from another says what it builds from: `fromApiLink`, `fromApiOrder`. Not `create`, `build`, `get`. One mapper per source, named `from<Source>`. A shared mapper that serves several API sources may be named for its target instead, such as `toAuthorSummary` shared by the post and the comment mappers. **SHOULD**.
  - Why: a generic name like `create` or `transform` says nothing about the input, so two mappers for two sources look alike and get swapped. `fromApiOrder` tells the reader which shape goes in.
  - Source: Named Constructors https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/named-constructors
  - Source: Named Constructors Over new Plus Setters https://codyssey.dev/quick-tips/named-constructors-over-new-plus-setters
  - From: DESIGN-009

## Honest dependencies

- `TSDESIGN-007` **Honest dependencies: pass in time, randomness and environment** Logic receives what it depends on as arguments. Only a small wrapper module per global touches the clock, the random source or the environment. **SHOULD**.
  - Time: a function that needs "now" takes `now` as an argument (a number or a `Date`; a default of `Date.now()` is fine). No bare `Date.now()` or `new Date()` inside rule logic.
  - Randomness: `Math.random()` and `crypto.randomUUID()` inside rule logic are hidden dependencies, like the clock and environment reads. The function takes the random value, or a function that makes one, as an argument.
  - Environment: `process.env` is read in one module, never inside a rule function.
  - Why: a function that reads the clock, the random source or the environment itself gives a different answer on every run and on every machine whose time zone or settings differ, and it cannot be tested without faking globals. An argument makes the input visible and keeps the test plain.
  - Source: Dependency Injection vs the Service Locator Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/dependency-injection-vs-service-location
  - Source: A Facade Is Service Location Too https://codyssey.dev/quick-tips/a-facade-is-service-location-too
  - Source: Service Location Is a Hidden Dependency https://codyssey.dev/quick-tips/service-location-is-a-hidden-dependency
  - Source: The Singleton Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-singleton-pattern
  - Source: Why Your Laravel Codebase Is Unmaintainable https://codyssey.dev/insights/why-your-laravel-codebase-is-unmaintainable
  - From: DESIGN-010

## Errors and outcomes

- `TSDESIGN-008` **Fail loudly, with a named error** An expected failure is signalled with a named error class and recognised with `instanceof` or a helper such as `isNotFoundError`; it is not a string compared with `error.message`. Nothing is swallowed, with the one exception of PHP-056: a `catch` around one operation whose comment says why the failure is safe to ignore. "Ignore errors" is not a reason. **SHOULD**.
  - An outcome the user's input causes is the exception: TSDESIGN-009 returns it as a discriminated union from a pure function.
  - Why: a named error can be caught on its own and keeps its meaning when the message wording changes, and a swallowed error hides a fault. For example, a repository throws `NotFoundError` when a lookup finds no row, the caller turns that case into a 404 response and rethrows every other error.
  - Source: Guard Clauses and Defensive Programming https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/guard-clauses-and-defensive-programming
  - Source: Exception Handling as Design https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/exception-handling-as-design
  - Source: Throw a Domain Exception, Not a Framework One https://codyssey.dev/quick-tips/throw-a-domain-exception-not-a-framework-one
  - From: DESIGN-012
- `TSDESIGN-009` **A discriminated union for outcomes the user's input causes** TSDESIGN-008 keeps named errors for faults and not-found. An outcome the user's input causes, which the caller handles case by case (an invalid or expired coupon code), is returned as a discriminated union (`{ ok: true; value: T } | { ok: false; reason: 'invalid' | 'expired' }`) by a pure function, and the caller handles it with an exhaustive `switch` (TS-012). **SHOULD**.
  - Why: throwing for routine validation turns it into control flow and forces every caller into `try`/`catch`, while a union shows each case in the type.
  - Source: The Result Pattern: An Alternative to Throwing Exceptions https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/result-pattern
  - Source: Result Objects When Failure Isn't Exceptional https://codyssey.dev/quick-tips/result-objects-when-failure-isnt-exceptional
  - From: DESIGN-013

## Lookup tables and options objects

- `TSDESIGN-010` **A lookup table beats a branching chain** When the code picks behavior by a kind (a category, a status, a section type), use a typed lookup (`Record<Kind, handler>`, typed by the union or enum) instead of an `if`/`else if` or `switch` chain, so a new kind fails to compile until it is handled. This holds for a discriminated union as well: the handler for each kind takes that kind's narrowed payload. This is the Strategy idea in its smallest form. **SHOULD**.
  - A `switch` that remains ends in a `never` exhaustiveness check (TS-012).
  - Why: the choice of behavior lives in one place, and the `Record` type makes a new kind a compile error until its handler exists, where an `if` chain falls through to its last branch with no error.
  - Check: the TS-012 guard-test row: a `switch` over a union or enum ends in a `never` exhaustiveness check.
  - Source: The Factory Design Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-factory-pattern
  - Source: The State Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-state-pattern
  - Source: The Strategy Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-strategy-pattern
  - From: DESIGN-015
- `TSDESIGN-011` **A function takes an options object when it has a boolean parameter, two or more positional parameters of the same primitive type, or more than three positional parameters** `formatPrice(amount, showSymbol, showCents = false)` becomes `formatPrice(amount, { showSymbol, showCents })`; `assignReviewer(postId, reviewerId)`, with two string ids, becomes `assignReviewer({ postId, reviewerId })`; a factory that gains a fifth positional parameter takes an object. **SHOULD**.
  - Why: at the call site `formatPrice(price, true, false)` says nothing about what each value means, and two arguments of the same primitive type can be swapped without a type error. Named options say what each value is at the call site, and their order does not matter.
  - Source: Primitive Obsession https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/primitive-obsession
  - Source: The Builder Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-builder-pattern
  - From: DESIGN-019
