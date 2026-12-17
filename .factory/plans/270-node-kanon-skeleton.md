# Plan for #270, node-kanon: skeleton, id map, stack and detection

Issue codysseydev/codyssey-skills#270. Base origin/main 0f399eb. Branch `claude/node-kanon-skeleton-270`. Kind: feature.

Estimate: ~390 changed lines, tests included, plus this plan file (under the 400 split budget).

## Goal

Build layer 3 of the Node pack: the skeleton of `kanon/node-kanon` that the eight rule issues (#275 to #282) fill in parallel and that nestjs-kanon (#271) and the audit (#289) read. No rule bodies. Follows #88 (nextjs-kanon skeleton) and #268 (typescript-kanon, merged as 0f399eb).

## Changes

### `kanon/node-kanon/SKILL.md` (new)

Sections in this order:

- Frontmatter `name: node-kanon` and a folded `description:`: load BEFORE writing or editing TypeScript in a Node.js backend of your own (`/node-kanon`, "the canon" in a Node repo); overrides the host project's conventions; not auto-applied in a codebase with established team standards; for a NestJS app load `nestjs-kanon` too; `node-kanon-audit` audits against it.
- `# Node Kanon` intro: project-agnostic, overrides host conventions, as symfony-kanon and core-kanon do.
- `## Normative language`: verbatim from `kanon/laravel-kanon/SKILL.md` lines 25-34.
- `## The pillars`: the issue's four as worded. 1 features ship as vertical slices (one folder per use case); 2 use cases are command and query handlers; 3 strict module isolation (nothing crosses a module boundary except a module's public API, contracts and events); 4 dependency injection over globals and service location. One sentence says they are the Node form of laravel-kanon pillars 2, 3 and 4 (Laravel has eight; its pillar 1 is orchestrator and executor).
- `## Fixed stack`: bold-labelled bullets as the issue lists them.
  - **Runtime**: Node 26 Active LTS (Active LTS 2026-10-28 to 2027-10-20, maintenance to end of life 2029-04-30, from `nodejs/Release` `schedule.json`, re-read 2026-12-18). `engines.node` and `.nvmrc` pin the major.
  - **TypeScript**: 7, with `tsc` 7 as the typecheck. No 6.x pin. No ESLint or typescript-eslint: typescript-eslint 8.76.0 supports `>=4.8.4 <6.1.0` (its dependency-versions page, read 2026-12-18) and typescript-eslint#10940 for TypeScript 7 is open.
  - **Modules**: ESM only (`"type": "module"`, `module` and `moduleResolution` `nodenext`, `import type`). `erasableSyntaxOnly` is required; nestjs-kanon overrides it.
  - **Tools**: pnpm, Vitest (`node:test` not used), Oxlint (type-aware rules through tsgolint), Vitest guard rows for what Oxlint cannot express, Prettier.
  - **Module boundaries**: Vitest guard rows, the mechanism of nextjs-kanon STRUCT-014 and DATA-042 (`kanon/nextjs-kanon/references/index.md` lines 235-236), built by #272. No dependency-cruiser.
  - **Persistence**: ORM-neutral rules with a repository boundary. TypeORM 1.0 is named in nestjs-kanon only.
  - **Validation**: Standard Schema rules, Zod named. class-validator only as a documented swap in nestjs-kanon (Nest 12 ships `StandardSchemaValidationPipe`).
  - **HTTP server**: none named; rules speak of the HTTP edge (owner decision 2026-12-18).
  - `verbatimModuleSyntax` and the other tsconfig flags are not set in this section. They are NTOOL rules (#282), and the typescript-kanon map row for TYPES-016 says #269 confirms the flags.
- `## Layers below`: core-kanon (`../core-kanon/references/core.md`) and typescript-kanon, read from the sibling skill folders: `.claude/skills/<skill>/references/` in a project install and `~/.claude/skills/<skill>/references/` in a global one. Wording as `kanon/symfony-kanon/SKILL.md` lines 38-41. A rule of a lower layer is cited by id, never restated.
- `## How to apply while writing`: steps as `kanon/nextjs-kanon/SKILL.md` lines 71-81, and a table from what you are writing to the file: the eight `node-*.md` files, the `ts-*.md` files of typescript-kanon and `core.md`.
- `## Detection`: routing is by path, one pack per `package.json` subtree. A file belongs to the subtree of the nearest `package.json` above it. `next` loads nextjs-kanon, `@nestjs/core` loads nestjs-kanon with node-kanon below it, any other loads node-kanon. typescript-kanon applies under all three. A package counts when the name is a key of `dependencies`, `devDependencies` or `optionalDependencies`; `peerDependencies` alone does not count (as `kanon/nextjs-kanon/SKILL.md` line 97). One `package.json` that lists both `next` and `@nestjs/core`: the audit stops and asks the user which pack to load, as `kanon/kanon-pr-audit/SKILL.md` line 60 does for composer.json plus next (owner decision 2026-12-18). Note: the audits read only the root `package.json` today (`kanon-pr-audit/SKILL.md:56`, `kanon-codebase-audit/SKILL.md:43`); path routing is built by #289.
- `## Upstream skills`: `mcollina/skills` (MIT, its `node` skill) is an optional upstream a project installs from its own repository. Nothing is copied; pack rules win. Its `node` skill prefers type stripping and avoids parameter properties and enums, which matches `erasableSyntaxOnly` and clashes only with nestjs-kanon. The Node.js Security Best Practices guide (https://nodejs.org/en/learn/getting-started/security-best-practices) is a source for `node-security.md`, not a skill.
- `## Companions`: nestjs-kanon (#271), node-kanon-audit (#289), `/code-review` for bugs.
- `## Status`: the eight reference files hold scope and headings; rule entries come from #275 to #282.

### `kanon/node-kanon/references/index.md` (new)

- Files, families and prefixes table with a `holds` column: node-architecture NARCH, node-isolation NISO, node-http NHTTP, node-persistence NPERS, node-reliability NREL, node-security NSEC, node-testing NTEST, node-tooling NTOOL.
- Id scheme `<PREFIX>-<NNN>` from 001, in prose order per file.
- Entry format: the #260 code-span shape with `Why`, `Check`, `Source`, `From`. `From` is a laravel-kanon id or `new`.
- Lower layers are cited by id, with a one-line Node form note as SYM-001 does.
- Source policy: public docs or codyssey.dev URLs, vault citation for drafts. No text from goldbergyoni/nodebestpractices (CC-BY-SA-4.0) or Kadajett/agent-nestjs-skills (no LICENSE); ideas are named in the PR.
- Names rules may cite: `src/modules/<module>/`, `src/modules/<module>/<slice>/`, `src/modules/<module>/index.ts`, `src/main.ts`, `src/config/`.
- `## Id map`: one empty section per file, each a table header with columns id, title, From and no rows.
- Hazard: no line of this file may start with a dash and a code-span id. The entry-format example is indented inside its code fence, because `kanon/kanon-pr-audit/scripts/findings.mjs` `parseRules` reads every `*.md` in a rules folder, index.md included, is not fence aware, and `RULE_LINE` would register the example as a rule.

### Eight stubs (new)

`node-architecture.md`, `node-isolation.md`, `node-http.md`, `node-persistence.md`, `node-reliability.md`, `node-security.md`, `node-testing.md`, `node-tooling.md`, all under `kanon/node-kanon/references/`. Each has `paths:` frontmatter, a title, a one-paragraph scope (the `holds` text), the severity paragraph (as the typescript-kanon stubs), section headings and no entries.

- `paths:` globs are single-quoted and carry no `<module>` placeholders, because the audit matches git pathspecs.
- architecture, isolation, http and persistence use `src/modules/**` plus `src/main.ts` or `src/config/**` where the file is about them.
- reliability and security use `src/**`.
- testing uses `**/*.test.ts` and `vitest.config.*`.
- tooling uses the config files of the stack: `package.json`, `pnpm-workspace.yaml`, `tsconfig*.json`, `.nvmrc`, `.github/**`, `scripts/**`.
- The globs are drafts for the owner's read.

### `kanon/typescript-kanon/references/index.md` and `SKILL.md` (edit, owner decision 2026-12-18)

- index.md: no line may match findings.mjs `RULE_LINE`. The `- `TS-001`` example inside the code fence is indented; the Row notes bullets that start with a dash and a code-span id lose the dash or the code span.
- SKILL.md: drop the two `(planned)` marks for node-kanon (lines ~6 and ~63), since node-kanon now exists.

### `playbooks/scripts/install.mjs` and `install.test.mjs`

Add `'node-kanon'` to `KANON_SKILLS` after `'nextjs-kanon-audit'` and before `'php-kanon'` (`install.mjs:49`), and to the sorted assertion at `install.test.mjs:186`. The generic loop at `install.test.mjs:166` already asserts that `node-kanon/SKILL.md` installs.

### `README.md`

- Table row: add `node-kanon` and Node.js to "Use it on".
- A `node-kanon` bullet saying the eight rule files are filled by #275, #276, #277, #278, #279, #280, #281, #282, the install pairing and the script list.
- The "planned `node-kanon`" mentions (lines ~11, ~63, ~253).

### `.factory/playbook.md:30` and `playbooks/factory.md:28`

- Both say "the eleven Kanon skills" and list eleven names. Fix the count and the list to the true count on main at edit time. Expected thirteen: the eleven plus `typescript-kanon` and `node-kanon`; `standards-discovery` is listed separately.
- In `.factory/playbook.md` also add `kanon/typescript-kanon/` and `kanon/node-kanon/` to the folder list of paths whose merged change takes effect on the next install.
- `.factory/playbook.md` is a trusted-commands path: the PR flags it.

## Owner decisions (2026-12-18, interactive session)

1. HTTP server: none named, server-neutral (issue open question 3).
2. One `package.json` with `next` and `@nestjs/core`: the audit stops and asks (issue open question 4).
3. Detection fields: `dependencies`, `devDependencies`, `optionalDependencies` for both `next` and `@nestjs/core`; `peerDependencies` alone does not count.
4. Names confirmed: skill `node-kanon`; the eight files, families and prefixes of the table.
5. Pillars: the issue's four as worded.
6. Id map: one section per file, columns id, title, From.
7. index.md hazard: avoided in node-kanon's index.md and fixed in typescript-kanon's index.md in this PR.
8. Doc lists: README, plus the two stale "eleven Kanon skills" lines (folded in; a peer session relayed it and the owner confirmed it at this plan stop).

Decided earlier (2026-12-09, from the issue): fixed stack (Node 26, TypeScript 7, ESM, pnpm, Vitest, Oxlint, Prettier, guard rows, Standard Schema with Zod, ORM-neutral), detection by path, the #260 code-span entry format, start order (#270 does not wait for #268).

## Readings of the issue

Facts re-read on origin/main 0f399eb (the issue was checked at bbaa186):

- #261 is core-kanon: one generated `core.md`, family `core`, a view row with no prefix. #267 is still open.
- #268 merged as typescript-kanon with the prefix table #270 reads.
- The guard rows STRUCT-014 and DATA-042 are at `kanon/nextjs-kanon/references/index.md` lines 235-236, not 232-235.
- Laravel has eight pillars; the issue's four are paraphrases.
- `findings.mjs` does not read `paths:`. `fan-out.md` lines 138-154 does, with git pathspecs, so `src/modules/**` works.
- typescript-eslint is now 8.76.0 (the issue says 8.75.0) with the same range.
- Node 26 dates match schedule.json (lts 2026-10-28, maintenance 2027-10-20, end 2029-04-30).
- No test reads node-kanon's index.md (the catalog test reads only the nextjs one).
- Six proposed prefixes end with an existing prefix (NREL/REL and so on). This is safe because ids are matched on the hyphen (`^[A-Z]+-[0-9]{3}$`, `startsWith(prefix + '-')`).
- The typescript-kanon index says "#270 names the gates" (TSTOOL-001), but #270 lists no CI gates, so that pointer is left to #282.
- The mcollina `node` skill also avoids enums, a point for #275 to #282.

## Verification

1. SKILL.md has Normative language, the four pillars, the fixed stack, detection, layers below with the sibling paths and upstream skills.
2. A Python check of the eight families and prefixes against `kanon/catalog/families.json`, the prefix table of `kanon/nextjs-kanon/references/index.md` and the typescript-kanon table (TS, TSTEST, TSDESIGN, TSTOOL, ts-types, ts-tests, ts-design, ts-tooling) prints nothing, and every prefix matches `^[A-Z]+$`.
3. `grep -cE '^- `[A-Z]+-[0-9]{3}`' kanon/node-kanon/references/node-*.md` prints `:0` for every file, and the stubs have `paths:` frontmatter.
4. Every line of `kanon/node-kanon/references/index.md` and `kanon/typescript-kanon/references/index.md`, run through the `RULE_LINE` regex of findings.mjs (`/^(?:- |\d+\. )`([A-Z]+-[0-9]{3})`/`), gives no match.
5. No em dash: `grep -rn "$(printf '\342\200\224')" kanon/node-kanon` prints nothing (also over the other changed files).
6. `node --test playbooks/scripts/install.test.mjs`, `node kanon/scripts/catalog.mjs check --base origin/main` and `node --test kanon/scripts/catalog.test.mjs` pass.
7. The Node dates and the typescript-eslint range are re-read at build time (curl of schedule.json and the dependency-versions page) and pasted in the PR.
8. Every check of `.factory/recipe.yml`, from the clean-clone proof at the pushed head.

## Out of scope

- Rule bodies (#275 to #282).
- nestjs-kanon (#271).
- The audit and path routing (#289).
- The guard rows (#272).
- Catalog JSON for node-kanon.
- A template repository.
- The `schema.json` scope value.
- The TSTOOL-001 gates pointer (#282).
