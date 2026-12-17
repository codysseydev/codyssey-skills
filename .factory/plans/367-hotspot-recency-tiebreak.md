# Plan for #367, kanon-codebase-audit: break flat-churn ties by recency

Issue codysseydev/codyssey-skills#367. Branch `claude/friendly-mcnulty-65757c`, cut from origin/main ece1145. Kind: bug fix. Tier 3, set by `kanon/kanon-codebase-audit/scripts/hotspots.mjs`.

Estimate: ~120 changed lines, tests included.

Owner decision, 2026-12-16 (issue #367, "Decided"): files with the same commit count are ordered by recency, the file whose newest commit in the window is most recent first. Path order breaks any remaining tie. The commit count, the 20% cut and the 12-month window do not change.

## Problem

`hotspots.mjs` ranks files with `counts.get(b) - counts.get(a) || path order` (lines 413 to 417). In a young repo every file has the same count, so path order alone fills the cut. In the Symfony pilot (#256) six template files under `Framework/` took the last six hotspot places, and feature files such as `BookSessionCommandHandler.php` were only pre-filtered. 4 of the audit's 10 findings sat on those six template files.

## Change

1. `kanon/kanon-codebase-audit/scripts/hotspots.mjs`
   - `churn()` also records, per file present at HEAD, the newest committer timestamp (`%ct`, seconds) among the in-window commits that touched it. It returns the counts and the newest timestamps. The `git log` window, `--no-merges` and `--no-renames` stay as they are.
   - The ranking sorts by count descending, then newest timestamp descending, then path ascending. Nothing else in `plan()` changes.
   - The timestamp is read from the git log output in a way a hostile file name cannot forge. The audited repo is untrusted (see the comment above `git()`), and a file name may hold any byte except NUL, including the 0x01 that a fixed marker would use. So the log format carries a per-run random nonce: `--format=%x01<nonce>%ct%x01`, with `<nonce>` from `crypto.randomBytes`, never printed and unknown to the repo. Observed layout under `-z --name-only` (git 2.x on macOS, checked on this repo): each record is `^A<nonce><ct>^A`, NUL, a newline, then the names, each NUL terminated; so the first name of each record has one leading newline that the parser strips, and only that one. A NUL-delimited token is a header only when it starts with `^A<nonce>`. A test adds a file whose name looks like a header with a guessed marker (`^A1999999999^A`) and checks that its recency is not forged. The existing odd-name tests (newline, backtick, bidi) must still pass.
   - `coverage.json` gets no new field. Its shape does not change.
   - `renderCoverage()` adds one line under the "Churn window" line that states the order: commits in the window, then newest commit in the window, then path.
2. `kanon/kanon-codebase-audit/SKILL.md`: the sentence in step 4 that says the script "takes the top 20% of files" also says that files with the same commit count rank by newest commit in the window, then by path.
3. `kanon/kanon-codebase-audit/scripts/hotspots.test.mjs`: three new tests, named `recency tie-break: ...`, so one name pattern selects them.
   - Flat counts (the issue's fixture): the root commit adds 12 `Framework/` template files, later commits add 12 module files (`Orders/`, `Sessions/`, `Users/`), one commit each with rising dates. Every file has 1 commit, 24 in-scope files, the cut is 10. The 10 hotspots are the 10 newest module files and no `Framework/` file. Two `plan` runs write byte-identical `coverage.json`. `coverage.md` states the order. This fails on main (path order picks `Framework/` first) and passes after.
   - Mixed counts: 30 files. 2 files with 3 commits (oldest dates), 12 files with 2 commits and distinct newest dates, 16 files with 1 commit (the newest dates of all). The cut is 10. The hotspots are the 2 three-commit files and the 8 two-commit files with the newest last commit. No one-commit file is in, although they are the newest: count outranks recency, recency orders the boundary tier.
   - Tie on count and on recency: two commits with the same committer timestamp, 12 files each, 1 commit per file. Path order decides: the 10 hotspots are the first 10 paths of the 24. This one passes on main today. It pins the last tie-break so it cannot be dropped.
   - The existing tests are expected to pass unchanged, because their fixtures break ties inside one commit or by equal dates. This is checked, not assumed.

## Test-first

Kind is bug fix, so the first commit after approval is the failing tests alone, subject `test: failing test for #367`. The command is `node --test --test-name-pattern='recency tie-break' kanon/kanon-codebase-audit/scripts/hotspots.test.mjs`. It must fail on an assertion about the ranking, not on a missing import or a syntax error. The test-first gate runs that command at the test commit. The tie-on-recency test passes at that commit by design.

## What does not change

The 20% cut, `MIN_HOTSPOTS`, the 12-month window, `--since`, `--top-percent`, detect signals, family routing, the `coverage.json` schema, the findings schema.

## Verification

- Gates: every check in `.factory/recipe.yml`, proven in a clean clone with `factory/factory-onboard/scripts/prove-recipe.py` at the pushed head. There is no GitHub Actions CI.
- Acceptance rows from the issue: (1) the new test fails on main and passes after (test-first gate); (2) the existing `hotspots.mjs` tests pass; (3) two runs of `plan` on the same repo and HEAD write identical `coverage.json`; (4) `coverage.md` names the tie-break rule.
- Acceptance row 5 of the issue (rerun on the Session Pack Tracker app at `2dd55da`) needs a private repo. It is a hand check for the owner, with the result kept private. Nothing from that repo goes into the PR, the issue or the build log.
- Reviews at tier 3: one independent reviewer on the default model, given the diff only. No Kanon audit: the change has no PHP. No dry run: no change under `factory/bootstrap/`.
- Trusted-commands guard: no edit to a gate command, so `flagged` is `[]`.

## Risks and who inherits them

- Recency is not authorship. A template file touched late (a dependency bump, a formatter run) ranks above a feature file written earlier at the same count. The auditor who reads the hotspot list inherits that. It is the decided design, and the Coverage section now says which rule ordered the list.
- When every file arrives in one commit, or in commits with the same timestamp, path order still decides. The third test pins this.
- If the timestamp parsing is wrong, the ranking silently falls back to path order, which is today's bug. The first test guards that.

## Out of scope

Weighting by author or by lines changed, a per-file recency field in `coverage.json`, any other defect from #256. Anything found on the way goes to a follow-up issue.

## Process

- No `factory` label on #367, so no claim, no dashboard events and no label changes. The plan stop, the PR read stop and the merge stop are this session's, answered by the owner.
- The last commit before the gates archives this plan (`git rm .factory/plans/367-*.md`, subject `chore(factory): archive the #367 plan`).
- Merge only on the owner's word: `gh pr merge <n> --squash --match-head-commit <full sha>` as `davorminchorov`. After the merge, one row in the vault build log with the `factory-log` skill.
