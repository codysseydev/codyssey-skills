---
name: standards-discovery
description: >-
  Reads a client's codebase and writes its conventions as a standards report and a project
  overlay (`.ai/kanon.yml` with `mode: project-first`, plus prose rules in `.ai/rules/project/`),
  for repos in project-first mode. It checks the client's AI policy record first, lists what may be
  read, checks every citation and Kanon rule name with scripts, and places the files on a branch
  or in the client's brain. Use it when the user invokes /standards-discovery, or asks to discover,
  document or extract the standards of a client's codebase, or to check a client's AI policy record
  before reading their code. Not for repos in canon-first mode (the default: no `.ai/kanon.yml`,
  or no `mode:` key in it), where the Kanon applies as written.
---

# Standards discovery

Project-first mode treats a client's own conventions as the standard. Before any client code is read, a policy record says whether AI may touch the repo. This skill runs that check first. A missing record, an incomplete record or a record that forbids the step stops the run, and the stop names the field that blocks. After the check it reads the repo, writes a standards report and a project overlay, proves them with scripts, and places them where the record allows.

## Inputs

- The policy record's path. It lives in the client's brain (the owner's notes for that client), not in the client's repo. `references/policy-record.md` has the template.
- The repo path.
- The model id of this session.
- A work folder in the client's brain, for example `<brain>/standards-discovery/<client>/`. Every file this skill writes goes there first.

The work folder ends up holding:

```
policy.json
inventory.json
standards-report.md
.ai/kanon.yml
.ai/rules/project/*.md
_build/
notes/
```

`_build/` is for your own helper files: a generator script, the digest, reader groups, drafts. `notes/` holds the reader notes (step 3). `check-overlay.py` never reads `_build/` or the notes `.md` files, only `notes/*.reads.json` (step 3), and `place` and `load` copy neither: they place only `.ai/kanon.yml`, `.ai/rules/project/*.md` and the report.

## Git on the client repo

Every git command you run, or a reader runs, on the client repo is `git --no-optional-locks ...`. Plain `git status` and similar commands refresh the index and write to `.git`, which changes its timestamps. The scripts in this skill already run every git call that way, with hooks, fsmonitor and the split index turned off, and a test proves they change no timestamp under `.git`. Your own commands need the flag too. Prefer the inventory over git: the paths, sizes, commit subjects and branches are in it.

## Step 1: the policy check

Run this before reading anything in the repo:

```
python3 <skill dir>/scripts/check-policy.py --record <record> --repo <repo> --model <model id> > <work>/policy.json
```

The script prints one JSON object and exits 0, 1 or 2.

- Exit 1 (`stop`): report each entry of `blocking` with its field and reason. Read nothing else in the repo. Stop.
- Exit 0 (`continue`): keep `warnings` for the standards report. A `symlink` or `unreadable` warning names a policy file the check did not read. The ignore files themselves are applied by the inventory, from the commit it reads.
- Exit 2: the command was wrong. Fix the arguments.

On `continue` the script has opened only `.aiignore`, `.cursorignore`, the root `README`, and `CONTRIBUTING` at the root, in `.github/` and in `docs/`. A warning is not a stop. It is a line in the report for the owner to read.

## Step 2: the inventory

```
python3 <skill dir>/scripts/inventory.py --policy <work>/policy.json --repo <repo> > <work>/inventory.json
```

The script reads the tracked files through git and prints the paths that may be read, by kind, plus `ignored`, sibling files, `sizes` (the byte size of every listed path, so a reader group can be sized), the last commit subjects with their shas, the branch names and `read_at`, the commit all later checks use. It reads `.aiignore` and `.cursorignore` from `read_at`, matches each file's patterns with git's own matcher, and joins the results, so a `!` line in one file cannot bring back what the other hides. `--repo` is the top level of the checkout, not a folder inside it.

- `no-code`: the tracked tree has no source file and no rule source. Tell the owner the repo stays canon-first until the client has rules of their own. Write no overlay. Stop.
- Exit 1 (`stop`): an ignore file at `read_at` is a symlink, a folder or a gitlink, so its patterns are unknown; a working-tree `.aiignore` or `.cursorignore` differs from `read_at`; a listed file in the working tree differs from its bytes at `read_at`, or is a symlink; `--repo` is not the top level; or a blob it needs is not in the local object store (a partial clone), since the scripts never fetch. Report the reason. Ask the owner to fix the cause, then rerun.
- Exit 0 (`inventory`): go on.

## Step 3: read

Read every path in `sources` and `siblings`, and the commit and branch lists. Never read a path in `ignored`, and never a path outside the inventory. Note each convention with `file:line` and a short quote. `references/reading.md` says what to look for in each kind of source.

When the listed files are more than one agent can hold in context, which is most repos, fan the read out to read-only reader agents:

1. Make the groups. Follow the kinds in `sources` and `siblings` (instructions, docs, linters with CI and scripts, framework config, architecture tests, sibling kinds). Use `sizes` from `inventory.json` to cut each group to about 100 KB of listed bytes, and split a large kind again. Write each group's paths to `<work>/_build/groups/<group>.txt`, one repo-relative path per line.
2. Launch readers in batches of at most 5, and start the next batch when one finishes. A launch past the concurrent limit is refused (20 readers launched in one message had 17 refused), so never queue more than 5. One reader gets a `git` group: the commit and branch lists, built from `commit_subjects` and `branches` in `inventory.json` and written to `<work>/_build/groups/git.txt`, since those lists are not file paths.
3. Give each reader its group file, the repo path, the `read_at` commit, `references/reading.md` and its notes path `<work>/notes/<group>.md` and its reads path `<work>/notes/<group>.reads.json`. A reader reads only the paths of its group, runs every git command as `git --no-optional-locks`, writes one line per finding to its notes file, and writes the reads file: a JSON array of the repo-relative path of every file it read (for example `["app/Models/User.php", "tests/UserTest.php"]`). The notes file uses this one format:

   ```
   <path>:<line> | "<quote>" | <the convention, in one sentence>
   ```

   The quote follows the report's quote rules (`references/standards-report.md`): at least 3 characters that are not spaces, and no `"`, `|` or backtick. For a git-history finding the path is `commit:<sha>` or `branch:<name>`, and a `branch:` finding has no quote.
   The `git` reader reads no files, so it writes no reads file.
4. A reader returns only its notes path, its reads path (none for the `git` reader) and the number of findings. It does not return the notes: they would fill your context, and the files already hold them.

Write the report and the overlay from the notes files, and check a citation against the file before you rely on it. Give each finding the Source of its group: `written down` for instructions and docs, `configured` for linters, CI, scripts, framework config and architecture tests, `pattern in code` for siblings.

## Step 4: map to the Kanon

The Kanon is the `kanon/` folder with `catalog/`, `core-kanon/references/` (the language-agnostic layer, rendered from catalog entries that stay in their own family's file), `laravel-kanon/references/`, `symfony-kanon/references/`, `php-kanon/references/` and `nextjs-kanon/references/` (with its `add-ons/` and `overlays/` folders). In an install it is `<skill dir>/kanon/`. In a codyssey-skills checkout the skill dir is `kanon/standards-discovery/`, and the Kanon is `kanon/` at the repo root, two levels up from the skill dir. The scripts look in the install first and then in the checkout. `--kanon-root <dir>` names a folder that holds `kanon/catalog/families.json`. The Kanon root, named or found by default, may not sit inside the work folder or the client repo, and both scripts refuse it when it does. `catalog-digest.py` needs `--work` and `--repo` for that check.

The frameworks are `laravel`, `symfony`, `php` and `nextjs`, detected as `kanon-pr-audit` detects them. With no root `composer.json` and no `next`, stop: it is neither a Composer-based PHP repo nor a Next.js app. A `composer.json` that requires `laravel/framework` is `laravel`, `symfony/framework-bundle` is `symfony`, and neither is `php` (plain PHP: a library, a CLI, a Slim or Laminas app), with the families `php-core` and `reliability`. A `composer.json` that requires both: ask the owner which one the overlay is for.

Next.js is detected as `kanon-pr-audit` detects it: `next` is a key of `dependencies`, `devDependencies` or `optionalDependencies` in the root `package.json` at `read_at` (`peerDependencies` alone does not count) and the repo has no root `composer.json`. With both files present, ask the owner which framework the overlay is for, and do not write one for both. The sources a Next.js project has are `AGENTS.md`, `.ai/rules/`, `tsconfig*.json`, `next.config.*`, the lint configs and the `package.json` scripts. Read an Oxlint config (`.oxlintrc.json`, `oxlint.config.*`), an ESLint config (`eslint.config.*`, `.eslintrc*`), or both: whichever the inventory lists.

A Next.js project has seven core families that always apply. An add-on family (`axios`, `cmdk`, `heroicons`, `mutation-testing`, `plausible`, `radix`, `sentry`, `syntax-highlighting`, `turnstile`, `untrusted-content`) or the `cloudflare` overlay applies only when its detection matches the project, the table in `kanon-pr-audit`'s `references/fan-out.md`. The digest and `check-overlay.py` both run those detections at the commit, so the digest lacks the rules of a family that does not apply, `Silent on` does not list it, and an overlay entry that names one of its rules fails. Write `Framework: nextjs` in the report.

Start from the digest, not from the reference files. It prints every rule ID of the framework's families with its keyword and first sentence. For `nextjs`, it reads `--repo` at `HEAD` to decide which add-on and overlay families apply:

```
python3 <skill dir>/scripts/catalog-digest.py --framework <laravel|symfony|php|nextjs> --work <work> --repo <repo> > <work>/_build/kanon-digest.txt
```

Open a reference file (named in `catalog/families.json`) only for a rule whose digest line is not enough to decide the effect. Name each Kanon rule by its ID. A convention that matches rules in several families gets one overlay entry per rule ID, each with its own evidence (`references/overlay.md`). For each convention pick one effect: `adopt`, `change`, `off`, or `project-only` when the Kanon has no rule for it. Write an `off` entry only for a rule that a note line contradicts, and cite that line as its evidence. A rule the notes never touch gets no entry. Write three outputs into the work folder:

- `standards-report.md`, following `references/standards-report.md`.
- `.ai/kanon.yml`, following `references/overlay.md`. Write `mode: project-first` and `ai_policy: required` on the next line. Quote `'off'`.
- `.ai/rules/project/<topic>.md` for each `change`, and for each `project-only` convention the code shows but nothing writes down.

## Step 5: check

```
python3 <skill dir>/scripts/check-overlay.py --work <work> --repo <repo>
```

It prints `ok` or every problem with where it is. Fix the drafts and rerun until it exits 0. It proves the overlay matches the schema, every entry names a real Kanon rule, every citation resolves in the repo at `read_at` and names a path the inventory lists there, and the report and the overlay agree. It recomputes that list from the repo and does not trust the lists in `inventory.json`. It checks `n of m` against what the readers read: `m` may not exceed the code files, in the folders the row cites, that `notes/*.reads.json` lists. That is a ceiling by the files read. It cannot catch an `m` that is too low, because a row may count a subset of the files read. Every path in a reads file must be one the inventory lists at `Read at`, and a `pattern in code` row with `n of m` fails when `notes/` holds no reads file. It trusts a reads file to list what the reader read, so it proves the row matches the reads files, not that a reader read every file it lists. It also proves that every instruction file at `Read at` is cited in a report row or named under `## Read, no convention`, so a rule file cannot go unread without the report saying so. It cannot prove a convention is right, so review the rows you are least sure of.

## Step 6: place

`--branch` and `--subject` are required when the record says `commit_ai_files: yes`, in the client's own style, read from the `subject` of each `commit_subjects` entry and from `branches` in `inventory.json`. They are optional when it says `no`, because nothing is committed.

```
python3 <skill dir>/scripts/place-overlay.py place --record <record> --model <model id> --work <work> --repo <repo> --branch <name> --subject <subject>
```

The script reruns the policy check and the overlay check, then reads `commit_ai_files` from the record.

- `yes`: it makes the branch with one commit holding `.ai/kanon.yml`, `.ai/rules/project/` and `.ai/standards-report.md`, on top of the report's `Read at` commit. It builds the commit with git plumbing on a temporary index, so the owner's checkout keeps its index, branch, `HEAD` and uncommitted files, and no hook runs. The commit takes its author and committer from git config only: the script drops every `GIT_*` variable, so a `GIT_CONFIG_GLOBAL`, `GIT_AUTHOR_NAME` or `GIT_COMMITTER_EMAIL` in the caller's environment is ignored. Set `user.name` and `user.email` in the repo or the user's git config. It stops when `.ai`, one of its folders or a target path is a symlink, a file or a gitlink at `Read at`. Ask the owner before the push and the PR, because both reach the client.
- `no`: it writes nothing under the repo. The files stay in the work folder. Its `next` line holds the `load` command with absolute paths. Tell the owner that running it copies the overlay into the working tree and adds two lines to `.git/info/exclude`, so `git status` stays empty. `load` stops when a target path is committed at `HEAD`, already exists with other content, or sits behind a symlink or a file, when `info/exclude` or its folder is a symlink, and when the record says `yes`.
- Exit 1: the record, the overlay check or a branch of that name blocks. Report it.

When the overlay lands on origin/main, `ai_policy: required` marks the repo as a client repo, and factory runs on it stop on `record` until the owner's registry has an entry for the client. `mode: project-first` only makes the project's rule win in the Kanon audits. Tell the owner.
