# Plan for #119 and #82, install the Kanon skills and document the install lag

Issues codysseydev/codyssey-skills#119 and codysseydev/codyssey-skills#82. Base origin/main 28afce8 (the plan was approved at 99bd2e6; rechecked and merged on 2026-12-03, see `## Changes since approval (2026-11-26)`). Branch `factory/119`. One PR closes both.

Kind (#119): bug fix
Kind (#82): feature

## Goal

#119: `install.mjs` installs `laravel-kanon`, `laravel-kanon-audit`, `symfony-kanon` and `nextjs-kanon` into `~/.claude/skills/<name>/`, so those installed copies stop lagging `kanon/` on main, and the `standards-discovery` snapshot of the Laravel and Symfony references keeps syncing.

#82: the docs say an install can be refused for as long as any lane holds a running claim lock, and that the lane's final message reports `refused`. No code change for #82.

## Decisions already made (owner, 2026-11-26)

1. `KANON_SKILLS` gains `laravel-kanon`, `laravel-kanon-audit`, `symfony-kanon` and `nextjs-kanon`.
2. #82: keep the refusal rule and document the lag.

## Data shape

`installMap` returns an ordered list of `{ prefix, dir, existingOnly? }`. A repo path can match more than one entry. It does today for no path, and it will for `kanon/laravel-kanon/references/*` and `kanon/symfony-kanon/references/*` once those two skills are listed: the skill entry (`kanon/<name>/` -> `~/.claude/skills/<name>/`) and the snapshot entry (`kanon/<name>/references/` -> `~/.claude/skills/standards-discovery/kanon/<name>/references/`). `planInstall` returns one entry per (file, matching target), so those files appear twice with different `dest`.

## The trap, and the fix

`planInstall` picks the target with `map.find(...)`, so the first matching prefix wins. `KANON_SKILLS` entries come before `KANON_SNAPSHOT` in `installMap`. Adding the names alone makes `kanon/laravel-kanon/references/*` match the skill entry first, and those files stop syncing into `~/.claude/skills/standards-discovery/kanon/laravel-kanon/references/`. `standards-discovery` reads them through `families.json` paths, so the loss is silent.

Fix: `planInstall` collects every matching target (`map.filter`) and emits an entry for each. The skipped-target, symlink and outside-the-root checks run per target, as they do now.

## Change

### `playbooks/scripts/install.mjs`

1. Line 44 (was 36):

```js
export const KANON_SKILLS = ['laravel-kanon', 'laravel-kanon-audit', 'nextjs-kanon', 'standards-discovery', 'symfony-kanon'];
```

2. In `planInstall`, replace the `find` and the single push. Shape:

```js
const targets = map.filter((t) => src.startsWith(t.prefix) && !skipped.includes(t.dir));
if (!targets.length) continue;
if (type !== 'blob' || (mode !== '100644' && mode !== '100755')) {
  throw new Error(`${src} is a ${type} with mode ${mode}; only regular files install`);
}
for (const target of targets) {
  const dest = join(target.dir, src.slice(target.prefix.length));
  // existing destDir symlink check, unchanged, keyed on destDir
  entries.push({ src, dest, mode, blob });
}
```

The type check stays before the push loop and runs only for files with at least one live target, as now. Everything else in the function is unchanged. `install()` already reads each blob once per entry; a doubled file is read twice, which is 14 extra `git cat-file` calls (13 Laravel reference files and 1 Symfony reference file on main today) and is not worth caching.

3. Update the header comment (lines 1-3, unchanged position): the list of what is installed names the Kanon skills, and a comment above `KANON_SKILLS` or `installMap` (lines 44 and 50-51) says one repo file can install to several places, so every matching target gets it.

### `playbooks/scripts/install.test.mjs`

Fixture and existing tests (they would otherwise break once the list grows):

- `baseFiles` (lines 47-63): delete `['kanon/laravel-kanon/SKILL.md', 'not listed\n']` (line 58). That line overwrites the `laravel-kanon` SKILL.md that the `KANON_SKILLS` map writes, and `laravel-kanon` is now listed.
- `baseFiles`: add explicit fixture files that do not depend on `KANON_SKILLS`: `kanon/laravel-kanon/SKILL.md`, `kanon/laravel-kanon-audit/SKILL.md`, `kanon/symfony-kanon/SKILL.md`, `kanon/nextjs-kanon/SKILL.md` (content `<name> v1`), `kanon/nextjs-kanon/references/nextjs.md`, and `kanon/not-listed/SKILL.md` (content `not listed`).
- `a folder under factory/, kanon/ or scheduled-tasks/ that is not in the list is not installed` (line 331): drop `assert.ok(!existsSync(join(f.skillsDir, 'laravel-kanon')))`, assert `!existsSync(join(f.skillsDir, 'not-listed'))` as now (it now covers `kanon/not-listed/`).
- `installs playbooks, the factory skills and standards-discovery from the ref and records the sha` (line 138): rename to "installs playbooks, the factory skills, the Kanon skills and standards-discovery from the ref and records the sha". Its `out.changed.length` assertion equals the file count on disk, so it still holds with doubled destinations (each dest is distinct).

New test, the failing one:

```js
test('a Kanon skill reference file installs to its skill folder and to the standards-discovery snapshot', () => {
  // asserts the four names are in KANON_SKILLS
  // runs the install, reads these paths and compares to ['php-core v1\n', 'php-core v1\n']:
  //   skills/laravel-kanon/references/php-core.md
  //   skills/standards-discovery/kanon/laravel-kanon/references/php-core.md
  // same for symfony-kanon/references/symfony.md
  // asserts laravel-kanon-audit/SKILL.md and nextjs-kanon/SKILL.md are installed
});
```

Read each path with `existsSync(p) ? read(p) : null`, not a bare `read`, so a missing file on main is a failed `deepEqual` and not an ENOENT. Use literal skill names in the test, not `KANON_SKILLS`, except for the one membership assertion (`assert.deepEqual([...KANON_SKILLS].sort(), [...])`). The test imports nothing new.

The first build commit is this test and its fixture lines alone, with the subject `test: failing test for #119`. On main it fails on the membership `deepEqual` and on the two-destination `deepEqual` (`[null, null]` against the expected content, since neither skill folder exists on main). The fixture edits pass on main: `laravel-kanon` is not listed there, so its fixture file is simply not installed.

### `playbooks/factory.md`

Line 22, first bullet ("Install first"). Replace the list of what it copies and the refusal sentence.

Old: "It copies `playbooks/`, the six factory skills, `standards-discovery` and the lane prompts from `origin/main` into `~/.agents/playbooks/`, `~/.claude/skills/` and `~/.claude/scheduled-tasks/<task>/SKILL.md`, and `factory/session/` into `~/.factory/session/.claude/`, so a merged change reaches the next run."

New: "It copies `playbooks/`, the six factory skills, `standards-discovery`, the four Kanon skills (`laravel-kanon`, `laravel-kanon-audit`, `symfony-kanon` and `nextjs-kanon`) and the lane prompts from `origin/main` into `~/.agents/playbooks/`, `~/.claude/skills/` and `~/.claude/scheduled-tasks/<task>/SKILL.md`, and `factory/session/` into `~/.factory/session/.claude/`, so a merged change reaches the next run."

Old: "It refuses with exit 3 while a running claim lock of any lane exists (a paused, resumable or stale lock does not block it, because that run no longer uses the scripts), because a hand copy in the middle of a run mixes versions."

New: "It refuses with exit 3 while a running claim lock of any lane exists (a paused, resumable or stale lock does not block it, because that run no longer uses the scripts), because a hand copy in the middle of a run mixes versions. The refusal is deliberate (#82). An install can therefore be refused for as long as any lane holds a running claim lock, which is hours when a lane runs an implement or a post-merge wait, and many ticks in a row with three lanes. The run goes on with the old copy and its final message reports `refused`, so a merged change reaches the installed copies late, not never."

Old: "When the install refuses or fails, the run goes on with the old or partly updated copy and says so in its final message."

Keep, but the new sentences above already say it for refusal. Change it to "When the install fails, the run goes on with the partly updated copy and says so in its final message." to avoid saying the same thing twice.

The build runs `check-playbooks.mjs` (see Tests, row 4), as plan 26 did.

### `README.md`

"Install" section (lines 172-236 on main 28afce8; the shell command and `factory/session/` paragraphs are already there).

1. The paragraph that starts "For the playbook, the factory skills" (its list already names `factory-run`): add the Kanon skills: "...`standards-discovery` (with a snapshot of the Kanon catalog and reference files), the Kanon skills (`laravel-kanon`, `laravel-kanon-audit`, `symfony-kanon`, `nextjs-kanon`) and the scheduled task prompts, run the install script from a checkout of this repo:"
2. The paragraph after the command: "each of those skills into `~/.claude/skills/<name>/`" stays. After "and never deletes a file." add: "A file that a skill later drops or renames stays installed, so remove it by hand."
3. Replace "It refuses with exit 3 while a claim lock in `~/.factory/locks/` is live." (wrapped over two lines in the file, so match "while a claim lock in" and "is live." separately) with: "It refuses with exit 3 while a claim lock in `~/.factory/locks/` is live. Any lane's lock counts (a paused, resumable or stale one does not), so an install can be refused for as long as any lane holds a live one, and a merged change can lag several ticks. The lane's final message reports `refused`, and the next armed tick with no live lock installs it."
4. The first paragraph ("Install `laravel-kanon` and `laravel-kanon-audit` side by side...") is about hand copying and stays.

### `.factory/playbook.md`

`## Notes`, the bullet on installed copies (line 30). Replace "the six factory skills and `standards-discovery` in `~/.claude/skills/`" with "the six factory skills, `standards-discovery` and the four Kanon skills (`laravel-kanon`, `laravel-kanon-audit`, `symfony-kanon`, `nextjs-kanon`) in `~/.claude/skills/`". The path list there is "`playbooks/`, `factory/`, `kanon/standards-discovery/` or `scheduled-tasks/`": add `kanon/laravel-kanon/`, `kanon/laravel-kanon-audit/`, `kanon/symfony-kanon/` and `kanon/nextjs-kanon/` to it. After "The install never deletes, so a file removed from the repo stays installed." add "An install can be refused for as long as any lane holds a running claim lock (#82), so a change can lag several ticks."

This file is on the trusted-commands guard list. The PR flags it.

No other file changes. `kanon/`, `scheduled-tasks/`, `kanon/standards-discovery/` and the catalog are not touched.

## Tests, one per acceptance criterion

| # | Criterion | Check |
|---|---|---|
| 1 | #119: `laravel-kanon`, `laravel-kanon-audit`, `symfony-kanon` and `nextjs-kanon` install into `~/.claude/skills/<name>/` | New test above, the `laravel-kanon-audit/SKILL.md` and `nextjs-kanon/SKILL.md` assertions and the membership assertion. Command: `node --test --test-name-pattern 'a Kanon skill reference file installs' playbooks/scripts/install.test.mjs` |
| 2 | #119: a reference file of `laravel-kanon` or `symfony-kanon` installs to both its skill folder and the `standards-discovery` snapshot | Same test, the two `deepEqual` reads for `php-core.md` and `symfony.md`. Fails on main, passes after the fix. |
| 3 | #119: the other install behaviours are unchanged (no delete, mtimes, locks, symlink refusals, task prompts) | The full `install-tests` recipe check. |
| 4 | #82: `playbooks/factory.md`, README "Install" and `.factory/playbook.md` say an install can be refused for as long as any lane holds a running claim lock, and that the lane's final message reports `refused` | Read the three files after the change. `check-playbooks.mjs` exits 0 with the new `factory.md` installed in a temp HOME, 1 when a quoted anchor changes (see below). |
| 5 | Tests pass per `.factory/recipe.yml` | The 15 recipe checks, proven from a clean clone at the pushed head commit (stage 5: `prove-recipe.py`, rows from `proof-gates.json`). |

Row 4 and the `check-playbooks.mjs` run: copy `playbooks/factory.md` to `$T/.agents/playbooks/` under a temp dir `$T` and run `HOME=$T node ~/.claude/plugins/cache/pstack-claude/pstack/<newest version>/skills/poteto-mode/scripts/check-playbooks.mjs $T` (newest on 2026-12-03: 0.9.143, re-run against current main's `factory.md`: exit 0). Expect exit 0. The edit touches only line 22, which holds no pstack anchor, so no altered-anchor run is needed beyond confirming exit 0. The real `~/.agents`, `~/.claude/skills`, `~/.claude/scheduled-tasks` and `~/.factory` are not touched.

Test-first rows: #119 is a `test-first` gate with `--command 'node --test --test-name-pattern "a Kanon skill reference file installs" playbooks/scripts/install.test.mjs'`. #82 is docs only: a `test-first` row with `--none "docs only, no behaviour to test"`, result `not_exercised`, reason under `## Merge assessment`. Since one PR closes both and the PR is a bug fix for #119, the gate runs with the command, and the #82 docs-only reason goes in the merge assessment.

## Probes against the code

Planning probes at base 99bd2e6 (worktree `.claude/worktrees/agent-a73b5ed0819abb560`), rechecked at 28afce8 on 2026-12-03.

- Baseline at 99bd2e6, 12 recipe checks pass: pick-up 108, post-merge 23, capture-ui 115, trial-decision 39, test-first 36 tests pass; bootstrap 5, event-model 4, factory-onboard 29 OK; install 30 and kanon-catalog-tests 43 pass; kanon-catalog-check prints `catalog ok: 14 family file(s), 326 entries`; standards-discovery-tests did not finish within 3 minutes. Those counts are stale: main now has 15 recipe checks and more tests (`install.test.mjs` grew with #150, #160, #172 and #174), and the catalog moved (#137, #144, #157). The recheck on 28afce8 did not re-run the suites. The build records the counts at the head commit from the clean-clone proof.
- The trap, proven with a throwaway script (not committed) that calls `planInstall` on `origin/main` through the real git boundary, before and after pushing the four names onto `KANON_SKILLS`:

```
before {"snapshot_laravel_refs":13,"snapshot_symfony_refs":1,"skill_laravel_refs":0,"skill_symfony_refs":0,"skill_laravel_audit":0,"skill_nextjs":0,"total":95}
after  {"snapshot_laravel_refs":0,"snapshot_symfony_refs":0,"skill_laravel_refs":13,"skill_symfony_refs":1,"skill_laravel_audit":1,"skill_nextjs":20,"total":118}
```

Adding the names alone moves all 13 Laravel and 1 Symfony reference files from the snapshot to the skill folder, so `standards-discovery/kanon/*/references/` receives nothing. With the fix the expected total is 118 plus 14 doubled entries, 132 at 99bd2e6. These totals are at 99bd2e6 only: at 28afce8 the same probe (temp target dirs, so no task folder exists and `existingOnly` prompts are skipped) prints `{"snap_laravel":13,"snap_sym":1,"total":106}` before the change, because the session profile, `factory-run` and the new lane prompt added files. The trap still holds at 28afce8: `planInstall` still uses `map.find` (line 134) and `KANON_SNAPSHOT` entries still come after `KANON_SKILLS` entries in `installMap` (lines 55 and 57). The kanon file counts on main are unchanged: 13 files under `kanon/laravel-kanon/references/`, 1 under `kanon/symfony-kanon/references/`, 20 under `kanon/nextjs-kanon/`, 1 under `kanon/laravel-kanon-audit/`.
- `check-playbooks.mjs` at origin/main `factory.md` in a temp HOME: "Every project playbook matches this pstack's playbooks.", exit 0.
- Not exercised: a real install into `~/.claude/skills/` (never touched by a run).

## Gates

From the worktree root, at the head commit, clean tree. These runs are for fast iteration. The evidence rows come from the clean-clone proof (stage 5), run last. Gate runs go to a `sonnet` delegate (Models and check tiers).

The 15 checks of `.factory/recipe.yml` at 28afce8, in recipe order (`dev-server-tests`, `startup-load-tests` and `run-cost-tests` are new since planning):

```sh
node --test playbooks/scripts/pick-up.test.mjs
node --test playbooks/scripts/post-merge.test.mjs
node --test playbooks/scripts/capture-ui.test.mjs
node --test playbooks/scripts/dev-server.test.mjs
node --test playbooks/scripts/trial-decision.test.mjs
node --test playbooks/scripts/test-first.test.mjs
python3 -m unittest discover -s factory/bootstrap/tests
python3 -m unittest discover -s factory/event-model/tests
python3 -m unittest discover -s factory/factory-onboard/tests
python3 -m unittest discover -s kanon/standards-discovery/tests
node --test playbooks/scripts/install.test.mjs
node --test playbooks/scripts/startup-load.test.mjs
node --test playbooks/scripts/run-cost.test.mjs
node kanon/scripts/catalog.mjs check --base origin/main
node --test kanon/scripts/catalog.test.mjs
```

Plus the `check-playbooks.mjs` run from row 4 (a `haiku` delegate), and the `test-first` gate for #119 (and its `--none` row for #82). Then the proof: push, stop the dev server (none was started), run `prove-recipe.py <worktree> --rev <pushed sha> --keep-going --workdir ~/.factory/proofs --out <evidence dir>/proof.json --gates-out <evidence dir>/proof-gates.json`, and take the recipe rows and `head_sha` from `proof-gates.json`. `kanon-catalog-check` needs `origin/main` in the clone. A red proof is a failing gate.

## Implement

One delegate, one worktree (`factory/119`), no fan-out, in this order:

1. Commit 1: the fixture lines and the new test only. Run the plan's command, see it fail on an assertion. Subject `test: failing test for #119`.
2. Commit 2: the `install.mjs` change. The new test and `install-tests` pass.
3. Commit 3: the three docs (`playbooks/factory.md`, README, `.factory/playbook.md`) for #82 and the Kanon list.
4. Commit 4, the last commit with changes of its own: `chore(factory): archive the #119 plan`, made with `git rm .factory/plans/119-install-kanon-skills.md` (stage 4, since #154). A fix after it first reverts it, then fixes, then archives again with the same subject. A merge of main may follow it and needs no new archive commit. The PR body links the plan at the plan commit, because the archive commit removes it from the branch tip. Stage 8 then opens no archive PR.

Tier: the change touches `playbooks/scripts/install.mjs` and its test (not Markdown, not under a tier 1 folder), so it is tier 3, set by `playbooks/scripts/install.mjs`, whatever the docs. Tier 3 checks: gates, trusted-commands guard, one independent diff review on the session's model (the repo's `## Review` is `None yet`, so no fan-out; record the reviewer with `fan_out_complete: true` and say so in the merge assessment), the acceptance run from the issue text as gate rows, no Kanon audit (the repo has no PHP) and no dry run (nothing under `factory/bootstrap/`). Recompute the tier at each new head. Models: implementation, reviews, the acceptance run, the merge assessment and the trial input on the session's model; gate runs, `evidence.json` and the test-first run on `sonnet`; `check-playbooks.mjs`, `git fetch` and label swaps on `haiku`. `trial-decision.mjs` runs with `--recipe .factory/recipe.yml`, `kind` `bug_fix` and `requires_kanon_audit` false.

Trusted-commands flag: `.factory/playbook.md` is on the guard list, so the PR flags it (`trusted_commands.flagged: [".factory/playbook.md"]`). `playbooks/factory.md` and `install.mjs` are not on the list. No edit to `.factory/recipe.yml`, `scheduled-tasks/` or `factory/session/`.

## Diagrams

No diagrams: no trigger fired.

## Changes since approval (2026-11-26)

Rechecked on 2026-12-03 against origin/main 28afce8 (the plan was approved at 99bd2e6). Nothing of substance changed: #119 and #82 are both still open, the trap is still there, and the approved list of four skill names still matches `kanon/` on main. Every owner decision above stands. What moved is listed so the build does not copy stale text.

No item needs an owner decision.

1. Base and line numbers. `KANON_SKILLS` is at `install.mjs` line 44 (was 36), `KANON_SNAPSHOT` at 45, `installMap` at 51-61, the `map.find` in `planInstall` at 134. Test file: `baseFiles` lines 47-63, the install test at line 138 (was 132), the not-listed test at line 331. `playbooks/factory.md` line 22 and `.factory/playbook.md` line 30 kept their positions, README "Install" is now lines 172-236. The code shape of `planInstall` is unchanged, so the Change snippet applies as written (`realRoots.get(target.dir)` and `checkedDirs` stay keyed per target and per destDir).
2. Quoted old text. Main now says "the six factory skills" (`factory-run` joined in #172), not five, and the install also copies `factory/session/` into `~/.factory/session/.claude/` (#150). The refusal sentence now reads "a running claim lock of any lane exists (a paused, resumable or stale lock does not block it ...)" (#174). The docs edits above quote this text.
3. #82 wording. After #174 the install refuses only for a running lock, so "any lane holds a claim lock" became "a running claim lock" in the new docs text. The rule the owner chose (keep the refusal and document the lag) is unchanged. #82 is partly documented on main: the refusal condition is stated, but the lag and the `refused` final message are not stated in `factory.md`, README or `.factory/playbook.md`. The lane prompts already report `refused` (exit 3) as the install result.
4. Gates: the recipe has 15 checks, not 12 (new: `dev-server-tests` #165, `startup-load-tests` #150, `run-cost-tests` #156). The recorded baseline counts are stale and dropped.
5. Process: the recipe rows now come from a clean-clone proof (#159), the plan is archived in the implementation PR's last commit (#154), which adds Implement step 4, change tiers set the reviews (#152; this change is tier 3), session layers apply (#154: one session, subagents only), and cheaper models run the gate and fetch steps (#152).
6. Merge risk, no action now: open PRs #171 (touches `playbooks/factory.md` and README) and #177 (README) may conflict with the docs commit. Merge main again before the gates. Open PR #146 touches only `kanon/catalog/` and its own plan file.
7. #44 is still open and no `kanon-pr-audit` is on main. `kanon/` holds `laravel-kanon`, `laravel-kanon-audit`, `nextjs-kanon`, `standards-discovery` and `symfony-kanon`, so the Overlap with #44 notes stand.

## Out of scope

- #82 code: a per-file atomic swap or a versioned install folder with a symlink flip. The owner chose to keep the rule and document the lag.
- Files other sessions own: #44 (`kanon-pr-audit`), #97 (`nextjs-kanon-audit`) and #67 (`standards-discovery`). This plan changes only `install.mjs`, its test, `playbooks/factory.md`, README and `.factory/playbook.md`.
- The `KANON_SNAPSHOT` list. It has `laravel-kanon/references` and `symfony-kanon/references` and no `nextjs-kanon/references`, since `standards-discovery` reads no Next.js files today. #67 owns that.
- Pruning installed Kanon files that a commit no longer has (Open decision 1).
- The stale installed copies on the owner's machine. One install after merge brings them up to date.
- Event model. Skip, no journey for internal tooling.

### Overlap with #44

#44 is planned in another session. It splits `kanon-pr-audit` out of `laravel-kanon-audit`, and the owner decides there whether `laravel-kanon-audit` becomes a thin pointer or is removed, so #44 may change the install list. The order of #119 and #44 is the owner's pick.

- If #44 lands first, #119 installs whatever skill names main has then, so the build checks `kanon/` on main and lists what is there.
- If #119 lands first, #44 adds `kanon-pr-audit` to `KANON_SKILLS`. If #44 removes `laravel-kanon-audit`, then under never-delete the installed `~/.claude/skills/laravel-kanon-audit/` stays as a stale copy until the owner deletes it.

## Open decisions

1. Never-delete for the Kanon skills. Chosen (recommended): keep never-delete. A later removal or rename in a Kanon skill, or #44 replacing `laravel-kanon-audit` with `kanon-pr-audit`, leaves a stale installed copy until the owner removes it by hand. The README and `.factory/playbook.md` say so. Alternative: prune files under each installed Kanon skill folder that the commit no longer has. That adds a delete path to a script whose header says "Nothing is ever deleted", a new test group, and a risk of deleting a file the owner put in a skill folder.
2. Order of `KANON_SKILLS`. Chosen (recommended): alphabetical, as in Change step 1, since `map.find` order no longer matters after the fix. Alternative: keep `standards-discovery` first and append the four, which makes a smaller diff.
3. The doubled `git cat-file` read for the 14 files that install twice. Chosen (recommended): read twice, no cache. Alternative: read once per blob in `install()` and reuse it. It saves 14 git calls per install and adds a map to `install()`.
