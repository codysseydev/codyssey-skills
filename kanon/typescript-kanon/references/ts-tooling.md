# TypeScript: tooling

Tooling and CI for a TypeScript project: dependencies, lint and type checks, CI workflows, scripts and Node version pins.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Lint and type checks

- `TSTOOL-001` **A change passes every gate CI runs:** the typecheck, the format check, lint with clean output (TSTOOL-002), the tests, and the build where the project has one. **MUST**.
  - Why: a change that fails one gate does not merge; running the fast gates locally shows most failures before the push.
  - Source: Claude Code Found 14 Rule Breaks in Merged Laravel Code https://codyssey.dev/insights/claude-code-found-14-rule-breaks-in-merged-laravel-code
  - From: TYPES-036
- `TSTOOL-002` **Lint output stays clean, and every lint disable names one rule and a reason after `--`.** Oxlint runs with `--max-warnings 0` and reports an unused disable directive as an error. A directive is written `// oxlint-disable-next-line <rule> -- <reason>` (Oxlint also honours `eslint-disable`). **MUST**.
  - Why: a stated reason tells review why the rule does not apply; no plugin checks the reason text, so review does.
  - Check: Oxlint with `--max-warnings 0`, and unused disable directives reported as errors. These are options, not rules: Oxlint has the `--max-warnings` flag, and its `reportUnusedDisableDirectives: 'error'` lint option reports an unused disable directive as an error.
  - Source: Claude Code Found 14 Rule Breaks in Merged Laravel Code https://codyssey.dev/insights/claude-code-found-14-rule-breaks-in-merged-laravel-code
  - From: TYPES-039

## Dependencies, config and CI versions

- `TSTOOL-003` **Dependencies are used, and in the right section.** A package in `package.json` is imported by source, scripts or config, or is a peer of one that is. Build tools sit in `devDependencies`. knip, a blocking CI step, reports an unused package, with its entry points set once in `knip.json`. **SHOULD**.
  - Why: a package nothing imports still installs and still gets update pull requests, for example a date library left behind after its last import was removed.
  - From: TOOLING-001
- `TSTOOL-004` **No dead scaffolding or unwired config.** A config file is referenced by a tool, and an installed lint plugin is loaded by the lint config, in `plugins` or `jsPlugins`. **SHOULD**.
  - Why: a config file no tool reads, or a lint plugin that is installed but never loaded, looks like a check that runs and is not one; for example a `jest.config.js` left in a repository that moved to Vitest.
  - From: TOOLING-002
- `TSTOOL-005` **CI reads its versions from one place and watches live branches only.** The setup step reads the Node version from `.nvmrc` (`node-version-file: .nvmrc`), and the `pull_request` trigger names only the live branches. TSTOOL-010 pins the major. **SHOULD**.
  - Why: a Node version typed into the workflow drifts from the one developers run, and a trigger on a branch nobody merges to spends CI time on work nobody reads.
  - From: TOOLING-003
- `TSTOOL-006` **A new package with an install script is added to `allowBuilds` in `pnpm-workspace.yaml`.** **SHOULD**.
  - Why: pnpm does not run the install script of a package that `allowBuilds` does not list, so a package that needs one, for example `esbuild`, is not set up until it is listed.
  - From: TOOLING-004
- `TSTOOL-007` **Packages that pin each other move together, with grouped Dependabot updates.** Packages whose peer ranges pin each other's versions are bumped in one change. Dependabot (`.github/dependabot.yml`) runs weekly with grouped updates: one group for each such family, one for everything else, and a weekly `github-actions` entry. **SHOULD**.
  - Why: a family whose packages peer-pin each other breaks when one member moves alone; a plugin package left one version behind its host package no longer matches the peer range.
  - From: TOOLING-006

## Scripts and CI workflows

- `TSTOOL-008` **Scripts are TypeScript.** Every file under `scripts/` that runs is `.ts`, so the Oxlint and `tsc` setup covers it. A `.json` data file that a script reads, such as a size baseline, is allowed. Scripts run with Node's built-in type stripping (`node scripts/x.ts`), with no `tsx` dependency, so they use no enums and no namespaces. `tsconfig.json` covers `scripts/**/*.ts`, so type-aware lint reads them, and the typecheck of `scripts/` runs with `erasableSyntaxOnly`, through its own tsconfig where the project's tsconfig does not set it: a script that needs more than type erasure fails the type check. Relative imports carry the `.ts` extension. **SHOULD**.
  - Why: Node's type stripping only erases types, so an enum in a script passes in the editor and fails when Node runs it; `erasableSyntaxOnly` makes that a type error first.
  - Check: the `tsc` option `erasableSyntaxOnly`.
  - From: TOOLING-007
- `TSTOOL-009` **A workflow declares least privilege, stops superseded runs and installs once per concern.** Each workflow sets `permissions: contents: read` at the top and a `concurrency` group keyed on the ref with `cancel-in-progress: true`. Typecheck and lint share one job: one install, two steps. **SHOULD**.
  - Why: a workflow token with write access lets one compromised action push to the repository, and a run on a superseded commit keeps a runner busy for a result nobody reads.
  - From: TOOLING-008

## Node version and type rules

- `TSTOOL-010` **`engines.node` names the major the suite passes on.** `package.json` sets `engines.node` and a `devEngines.runtime` block to one major, `<major>.x`, so a shell on another major fails with `EBADDEVENGINES` instead of running a suite it was not checked on. `.nvmrc` and the CI Node version (TSTOOL-005) name the same major. **SHOULD**.
  - Why: a developer on another Node major sees failures CI never sees, or passes CI never checked; the pin turns that into one clear install error.
  - From: TOOLING-009
- `TSTOOL-011` **A symbol that is only a type is imported with `import type`.** `typescript/consistent-type-imports` enforces it, so `import { PageMeta } from './page-meta'` becomes `import type { PageMeta } from './page-meta'`. **MUST**.
  - Why: an `import type` is erased at build time, so a type-only import never pulls a module into the bundle or adds an import cycle at run time.
  - Example: the first block breaks the rule, the second follows it. Both assume `page-meta.ts` exports `export type PageMeta = { title: string };`.

    ```ts
    import { PageMeta } from './page-meta';

    export const meta: PageMeta = { title: 'Home' };
    ```

    ```ts
    import type { PageMeta } from './page-meta';

    export const meta: PageMeta = { title: 'Home' };
    ```
  - Check: Oxlint `typescript/consistent-type-imports`.
  - From: TOOLING-010
- `TSTOOL-012` **Optional chaining on a value the type says is present fails lint.** `typescript/no-unnecessary-condition` (type-aware) makes `a?.b` on a non-nullable `a` an error, and it also shows types that call a field required when the API can omit it. The rule runs on every ts file, scripts included, so new code follows it without a folder to add. Lint reads the same `tsconfig.json` as the typecheck, including `noUncheckedIndexedAccess` (TS-013), so a guard on `array[i]` is not reported and needs no disable. **SHOULD**.
  - Why: a `?.` on a value that cannot be missing hides which values can; when the API can omit a field, the report points at the type that says it cannot.
  - Example: the first block breaks the rule, the second follows it.

    ```ts
    type Order = { id: string; customer: { name: string } };

    export function customerName(order: Order): string {
      return order.customer?.name ?? 'unknown';
    }
    ```

    ```ts
    type Order = { id: string; customer?: { name: string } };

    export function customerName(order: Order): string {
      return order.customer?.name ?? 'unknown';
    }
    ```
  - Check: Oxlint `typescript/no-unnecessary-condition`, type-aware.
  - From: TOOLING-011

## What is NOT a violation

- A package used only by a config file, or only as a peer dependency.
- A `^` range for a package that is not in a peer-pinned family (TSTOOL-007).
