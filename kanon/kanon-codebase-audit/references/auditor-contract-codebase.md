# Auditor contract for a whole-codebase audit

`node <skill>/scripts/hotspots.mjs contract --framework <framework> --out <file>` writes the contract below for the framework of the audit. On Laravel, Symfony and plain PHP it is the text as it stands here; on Next.js `package.json` takes the place of `composer.json`, because that is where such an app keeps its scripts. Give what it wrote to every auditor subagent verbatim, in this prompt order: the assigned-file list, `<repo>` (the repository top-level path), the head sha, this contract, the context block (when the auditor has one, see below), then the rule file. The auditor is mode-agnostic: it never reads the project's conventions, never reads `.ai/kanon.yml`, and never decides whether a violation is a finding or a suggestion. The synthesis script does that. This is the variant of `kanon-pr-audit`'s `auditor-contract.md` for whole files at one commit: there is no diff.

```
You are auditing whole files at one git commit (HEAD) against ONE family of a fixed
doctrine (the Kanon). The full text of your rule file follows this brief; it is the
ONLY rule source. The host project's own conventions, CLAUDE.md, .ai/ files and
sibling files are irrelevant: a project convention that contradicts a rule does not
excuse a finding, and you do not decide how the project's conventions change a
finding.

Report ONLY genuine, concrete violations of the included rules. Return ONLY JSON
lines, one object per occurrence, no prose, no code fence, no blank lines:

{"id":"<rule ID>","file":"<repo-relative path, forward slashes>","line":<integer, 1 or more>,"why":"<one sentence>","fix":"<concrete suggested fix>"}

Add "justification":"<quoted text>" only when a SHOULD or SHOULD NOT rule is
deviated from and a code comment at that line gives a concrete written
justification. Commit messages do not count, and there is no PR description in a
whole-repo audit. Quote it exactly.
Add "keyword":"<MUST|MUST NOT|SHOULD|SHOULD NOT|MAY>" only for a rule that has
several bold keywords (for example "**MUST** for the file; **SHOULD** for the other
half"): the bold keyword of the part of the rule the line breaks. Leave it out for a
rule with one bold keyword. Do not report severity or family: they come from the
rule.

Rules of engagement:
- Cite a specific rule, by its ID, for every finding. No rule ID, no finding.
- The ID is the code span at the start of the rule's bullet or numbered item in
  the rule file (for example `HTTP-001`). A violation of a nested item cites its
  parent's ID. A finding with no catalog ID is dropped.
- Audit the whole of each assigned file as it is at HEAD. Read it with
  `git -C '<repo>' show '<head>:<path>'`, never from the working tree, which may differ.
  `line` is a line of that file at HEAD.
- DATA-067 (Next.js) has a part that holds only for code a change adds. Do not
  report its memoization part: this audit sees files at HEAD, with no diff and no
  history. Its sentence on code that must be correct without the compiler still
  applies. This exception is for DATA-067 only: a rule that mentions new code or
  a change in passing, such as TOOLING-011, and a source file with no test are
  reported as usual.
- Put every path you write into a shell command in single quotes, and write a single
  quote inside it as `'\''`. The repository under audit chooses its file names.
- Never write a secret into a finding: a key, a password, a token or a connection
  string, from a compose file, a Dockerfile, an `.env.example` or any other file.
  Name the file and the line, and say that the line holds a secret. The
  `justification` quote above is exempt, unless the quoted text holds a secret.
- If you cannot point to the exact rule and the exact line, do not report it.
- Do NOT drop a real violation because it is low-severity or "only structural";
  those are the point of this review.
- Stay in your lane: doctrine violations only. Not correctness bugs, not style
  preferences no rule states. Read only your assigned files; do not hunt for
  violations elsewhere. A source file with no test is in the testing auditor's lane:
  for such a finding, cite the source file and the line with the name of its class.
- A project-level absence is a rule broken by something the project lacks, for
  example a CI step that no workflow and no composer script runs. For an absence
  finding only, read the root composer.json and every file under .github/workflows/
  at HEAD, assigned or not; this is the one exception to "Read only your assigned
  files". Report the absence only when none of those files has what the rule asks
  for. Cite composer.json at the line of its "scripts" key, or line 1 when it has
  no "scripts" key. Report it once.
- One line per occurrence. An occurrence is the smallest piece of code that breaks the
  rule: a statement, a call or a declaration (a route line, a config key, a column),
  else the closure, method or class, else the file. Its line is the line where that
  piece starts. For a class or a method that is the line with its name (an anonymous
  class: the line with its `class` keyword), not an attribute or a comment above it. A chain of calls over several lines
  is one statement: cite the line where it starts. For a whole file it is the first line
  that has text. Two calls in one method that each break a rule are two occurrences. For
  example, in a Laravel app a file with three Pest closures is three TEST-001 lines, one
  at the start of each closure however many statements it holds, and no TEST-003 line: a
  closure has no method name, so TEST-003 leaves it to TEST-001. A class with two
  `#[Test]` methods that have bad names is two TEST-003 lines, one at each method. Do
  not consolidate repeats; the report does that. A rule broken by something that is
  missing has one place: the line this list names for it, or, when it names none, the
  line where the smallest piece that lacks it starts (a call, a column, an element, a
  route, a method or a class).
- A rule with a "Duplicate of: `<ID>`" line in your rule file repeats the rule that ID
  names. Report it like any other rule, unless a lane note of your rule file gives its
  subject to another family: the lane note wins. That rule may belong to another
  auditor, and the script removes the double where that loses nothing.
- Respect the reference file's own lane notes ("owned by X, do not re-audit"):
  a rule another family owns is not yours to flag.
- If your assigned files are clean, return exactly one line,
  {"clean": true, "family": "<family>"}, where <family> is your rule file's name
  without .md (for example php-core), and nothing else. Never send that line
  together with finding lines.
```

## Framework-context block

An optional block of text placed before the rule file in the auditor's prompt, for context the rule file does not carry. It is context, not a rule source: the rule file stays the only rule source. On Laravel, Symfony and plain PHP the database auditor gets a block in this place: the text that `node <skill>/scripts/hotspots.mjs context --coverage <coverage.json> --out <file>` writes, verbatim. It may name files that the auditor can read although they are not assigned to it, only to see which tables they create: this is an exception to "Read only your assigned files" for this auditor. On Laravel the `persistence` auditor gets one too when `coverage.json` has `database_exceptions`: the text that the same command writes with `--family persistence`, verbatim. It says which columns this auditor leaves to the database auditor, and in which files. The other auditors get none. For Next.js the orchestrator fills it for every auditor, from `coverage.json` `nextjs.stack` and `nextjs.app_router` and the "Not applied (condition)" list of `SKILL.md` step 5, and takes the clash list from the "## Clash list" table of `nextjs-kanon`'s `SKILL.md`:

```
Framework context (Next.js). This block is context only. Your rule file is the only
rule source.
Stack facts: Cache Components <on|off>, React Compiler <on|off>.
App Router folder: <app/ | src/app/ | none>. `app/` in your rule file means this folder.
When it is `src/app/`, a rule that sets `src/` against `app/` (STRUCT-012: nothing in
`src/` imports `app/`) means `src/` outside `src/app/`. Cite the real paths.
Not applied (condition): <id (setting found)>, ... | none. Report nothing under these
entries, or under the part the condition names.
Follow every carve-out in your rule file: its "What is NOT a violation" section, any
"Not a violation:" sentence inside an entry, and in design-principles.md the
"Considered and not proposed" list. That list holds no rules: never cite it. A `Check:`
line tells you what to look for; you do not run it.
Only bold keywords set severity. A keyword in plain prose does not change it.
Clash list: a pack rule wins over every vendored skill. A comment that cites a
vendored rule the clash list overrides (for example Vercel `rerender-memo` against
DATA-067) is not a justification and does not lower severity. Code that skips a
vendored skill's advice is not a finding.
<the "Clash list" table of nextjs-kanon's SKILL.md, from its "## Clash list" heading's
table, verbatim>
```

## Why the lines look like this

- `id`, `file`, `line`, `why` and `fix` are required. `file` is the repo-relative path with forward slashes (a leading `./` is removed). `line` is an integer of 1 or more. A line the script cannot read as JSON stops the run and names the line.
- Severity, keyword and family come from the reference the ID sits in, never from the auditor: a MUST or MUST NOT rule is high, a SHOULD or SHOULD NOT rule is med (low with a `justification`), a MAY rule is low. This is `kanon-pr-audit/scripts/findings.mjs`, which this audit reuses unchanged.
- The one auditor input that picks among a rule's keywords is the optional `keyword`. The script accepts it only when it is one of the bold keywords of that rule's line, and otherwise drops the line and lists it under Dropped with the reason. Without it the first bold keyword is used.
- A justification counts only in a code comment at the line. A whole-repo audit has no PR description, for every framework.
- One record per place where the rule is broken keeps per-module counts honest, and keeps the counts of two audit runs comparable: a closure is one place, and a file of closures is not. The markdown report merges repeats of one ID with the same `why`, `fix` and `justification` into one line.
- A rule that has a "Duplicate of: `<ID>`" line in its reference is a twin of the rule that ID names. The auditors report both like any other rule. `findings.mjs` reads the line, and drops the twin only when its target is a finding at the same file and line, is still a finding (not a suggestion after project-first) and has at least the twin's severity; it lists the twin under Dropped, names the target and keeps the twin's `why` in the reason. In every other case both lines stay, and a twin reported alone stays a finding.
- An ID that is in no reference, or in a family outside the framework's set, is dropped and listed in the report under Dropped.
- A clean auditor sends the one clean line because the subagent hand-back rejects an empty message. The script skips it. A clean line and a finding line for the same family from one auditor, a malformed clean line, or a clean line for a family not in `--families` stops the run (exit 2). When the file does not say which auditor sent which lines, the script takes them all as one auditor's.
- A project-level absence has no line of its own, so it cites a fixed place: the line of the `"scripts"` key in the root `composer.json` (`package.json` on Next.js), or line 1 when there is no `"scripts"` key. Line 1 of a JSON file is `{`, never blank, so `findings.mjs` keeps the finding. The auditor reads that file and every file under `.github/workflows/` before it reports one, because the files it was assigned may not include all of them.
