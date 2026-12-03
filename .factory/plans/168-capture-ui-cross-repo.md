# Plan for #168, capture-ui takes SHAs and Playwright from other repos, sign-in per path

Issue codysseydev/codyssey-skills#168. Base origin/main e3c97dc. Branch `factory/168`. Design note: `Technical/Backend UI Captures.md` in the codyssey-docs vault at commit 86534838 (sections "capture-ui.mjs changes" and "Gate and trial merge mode", decisions 3, 7, 8, 11, 12).

Kind: feature

## Goal

A backend factory run can capture frontend pages served by the backend branch and two admin panels with different login forms. `capture-ui.mjs` gets three changes: `--sha-from`, `--playwright-from`, and a `sign_in` list keyed by path prefix. `playbooks/factory.md` gets the `frontend-smoke` gate row, the on-purpose-break rule and the trial input rules. Runs without the new flags and with a single `sign_in` object behave as today.

## What exists today

Line numbers are origin/main e3c97dc, `playbooks/scripts/capture-ui.mjs` unless noted.

| Question | Answer from the code |
|---|---|
| Where SHA, branch and base_sha come from | `makeDeps().gitInfo(project)` (:301-320) runs `git -C <project> rev-parse HEAD`, `rev-parse --abbrev-ref HEAD` and `merge-base HEAD <origin/HEAD or origin/main>`. `cmdCapture` calls it once with `o.project` (:736). `makeEntry` (:446-465) writes `sha` and `branch` on every shot, and `base_sha` and `base_ref` on `before` shots only. Failure returns nulls and the shot keeps `sha: null`. |
| How Playwright resolves | `makeDeps().loadPlaywright(project)` (:300) is `createRequire(join(project, 'package.json'))('playwright')`. Callers: `cmdCapture` :775 and `cmdCompose` :944, both with `o.project`. `createRequire` resolves upward from that folder, so any folder with Playwright in its `node_modules` works. |
| Where config and masks come from | `tryConfig(d, o)` (:162) reads `.factory/ui-capture.json` from `o.project`'s `origin/HEAD` or `origin/main` via `readConfigText` (:327-351), or `--config`. Masks are `cfg.masks` plus `--mask` (:759). Credentials come from `readCredentials(d.env, o.project, ...)` (:532), which reads `<project>/.env` then `.env.local`. |
| Where the evidence dir comes from | `evidenceDir(env, o.repo, o.issue, o.attempt)` (:232) and `imageBlockReason(d, o.repo)` (:1006). Both use `--repo` only. No change. |
| How auth state is stored | One file per evidence dir: `auth/state.json` plus `auth/state.meta.json` (`{origin}`), mode 0600, in `ensureAuth` (:516-579). A file whose recorded origin differs from the base URL is discarded (:520-530). `cmdCapture` holds `authFile` (:765), calls `ensureAuth` once before any shot (:787, failure fills every shot with `sign-in failed`), and opens one context per viewport with that `storageState` (:790-795). |
| How `sign_in` is validated | `parseConfig` (:131-151): an object with the 7 required keys (`path`, `email_selector`, `password_selector`, `submit_selector`, `signed_in`, `env_email`, `env_password`) and optional `signed_in_phone` and `open`. Unknown keys, a bad path (`isSafePath`, not `/`, no `?` or `#`), env names outside `FACTORY_TEST_[A-Z0-9_]+` and bad proofs are `ConfigError`s. Every error is recorded as `ui-capture.json invalid: ...` and every shot is `not-exercised` (:162-170). |
| Where `sign_in` is read | `onSignIn(cfg, url)` (:582-591, exported, tested at test:1392); `ensureAuth` :531, :564-566; `shootOne` :626 (stale-auth redirect check) and :634-650 (signed-in proof, `signed_in_phone`, `open`). `--sign-in` is a boolean (:1126, :1141); without a config `sign_in`, it records `no sign-in config` (:772). |
| Stale auth and proof retry | `StaleAuthError` (a redirect onto the sign-in path) and `ProofMissingError` (proof not visible) both land in the `catch` at :814-834: delete `authFile`, `ensureAuth` again, new context, retry the shot once. A failed re-sign-in sets `authFailed` (:785, :820-823), which skips every later shot of the run, across viewports. |
| How the manifest records shots | `manifest.json` is an array written under an O_EXCL lock (`withManifest` :396, `saveEntries` :436). One entry per phase, route and viewport (`upsertEntries` :240). Keys: `phase route url viewport file caption sha branch console_errors failed_requests ignored truncated result captured_at`, plus `base_sha` and `base_ref` (before), `raw`, `new_errors`, `pre_existing`, `flaky` (after), `reason` (not exercised). |
| What reads `sha` | `prBody` (:1033-1072: table column Head SHA, compare entry kept only when `a.sha === e.sha`), `compareHtml` (:880-887: `base_sha ?? sha` and `sha`), `cmdCompose` `mk` (:926). All read `sha`, so it must stay the repo whose code is under test. |
| Trial input | `playbooks/scripts/trial-decision.mjs:92-94` takes `ui: { changed: boolean, not_exercised: count }` and :156-158 hands over when `ui.changed` and `not_exercised` is not 0. The script needs no change. The rules for filling it are prose in `playbooks/factory.md` (stage 6, the Trial merge mode bullet, line 162). |
| UI gate prose | `playbooks/factory.md:152`, stage 5 "UI gate" bullet. "Give up after three fix rounds" is :159. Stage 2 UI evidence is :140-142. |

## Change

### `playbooks/scripts/capture-ui.mjs`

**1. `capture --sha-from <dir>`.**

- `parseArgs` (:1120-1188): add `--sha-from` to `FLAGS.capture`; set `o.shaFrom`. A missing value is the existing `needs a value` usage error. `detect`, `compose` and `markdown` reject it as an unknown flag.
- `cmdCapture` :736: `const git = d.gitInfo(o.shaFrom ?? o.project)`. Config (:726), masks (:759), credentials (:532), Playwright and `--repo` keep following `--project` and `--repo`.
- Second field on the shot: `project_sha`, the HEAD sha of the `--project` repo. It is written only when `--sha-from` is set (`makeEntry` :446, via a `project_sha` property on the `git` object), so a run without the flag writes the same manifest keys as before. `sha`, `branch`, `base_sha` and `base_ref` stay the fields every consumer reads, so `prBody`, `compareHtml` and `cmdCompose` need no change. Why `project_sha` and not `frontend_sha`: the script is repo-agnostic, and the flag's counterpart is `--project`, whose repo is the frontend in smoke runs but the backend in admin runs.
- A `--sha-from` dir whose HEAD cannot be read (`gitInfo` returns `sha: null`) records every shot `not-exercised` with reason `sha-from unreadable`, still exit 0. Without that, a wrong path would silently write `sha: null` and the PR table would show `unknown`. Without `--sha-from` the null case is as today.
- `project_sha` is not copied to `compare` entries and not shown by `markdown`. The issue does not ask for it.

**2. `capture --playwright-from <dir>` (and `compose`, see open question 1).**

- `FLAGS.capture` and `FLAGS.compose` gain `--playwright-from`; set `o.playwrightFrom`.
- :775 and :944: `d.loadPlaywright(o.playwrightFrom ?? o.project)`. `makeDeps().loadPlaywright` (:300) already takes a dir, so it does not change. The error text `playwright unavailable: ...` stays.
- Why `compose` too: an admin run's `--project` is the backend worktree, which has no Playwright. `compose` loads Playwright the same way, so without the flag an admin run could capture but never compose its before and after pairs.

**3. `sign_in` as a list.**

- Shape: `sign_in` is either the existing object or a non-empty array of objects. Each array entry takes the object's keys plus a required `prefix`. `prefix` in a single object stays an `unknown key sign_in.prefix` error, so the object form is unchanged.
- `parseConfig` :131-151: move the object checks into `parseSignInEntry(s, label)`, with `label` `sign_in` for the object (error text unchanged) and `sign_in[<i>]` for list entries. Entry checks added for a list:
  - the array is not empty;
  - `prefix` is required and passes `isSafePath` (single leading `/`, no control characters), has no `?` or `#`, and has no trailing `/` unless it is exactly `/`;
  - prefixes are unique (exact string match), or `sign_in[<i>].prefix duplicates sign_in[<j>].prefix`;
  - the entry's own `path`, env names and proofs are validated as for the object. `path` need not lie under `prefix` (a frontend login at `/login` can serve prefix `/dashboard`).
- Matching: new exported `signInFor(cfg, route)` returns the entry for a route, or `undefined`.
  - Object: the object, for every route (today's behaviour).
  - List: take `new URL(route, baseUrl).pathname`, keep entries whose prefix equals it or is followed by `/` in it (`/` matches everything), pick the longest prefix. Match is on a path boundary, so `/admin` does not match `/administrator`. The query string is ignored. No match returns `undefined`, and the route is shot without signing in, even with `--sign-in`.
- `onSignIn(cfg, url)` (:582) stays exported with the same behaviour for an object, and for a list is true when `url` is on any entry's sign-in `path`. `shootOne` and `ensureAuth` use a new `onSignInEntry(entry, url)` for the shot's own entry, so the stale-auth redirect check is "landed on my entry's sign-in page".
- Auth state file per entry: the object keeps `auth/state.json` and `auth/state.meta.json`. A list entry uses `auth/state-<fileSlug(prefix)>.json` and `auth/state-<fileSlug(prefix)>.meta.json` (`fileSlug` :230, slug plus sha1 prefix, so `/a-b` and `/a/b` differ). Same mode 0600, same origin check. `ensureAuth(ctx, browser, entry)` (:516) takes the entry and reads that entry's file and env names.
- `cmdCapture` :757-838: shots are grouped by viewport as today; inside a viewport each shot looks up its entry with `signInFor` and gets a context from a map keyed by entry (created on first use, with that entry's `storageState`, closed at the end of the viewport). Shots with no entry, or any shot without `--sign-in`, use a context with no `storageState`. Shot order and the manifest order stay as today.
- `ensureAuth` runs once per entry needed, before its first shot. For an object that is the same single upfront call, and a failure still fills every shot with `sign-in failed` as at :788. For a list, a failed entry marks only that entry's shots `sign-in failed`, and the other entries' shots run. `authFailed` (:785) becomes per entry, so a failed CP login does not skip the Filament shots.
- `--sign-in` keeps its meaning: sign in where the config says. With a list it signs in only the routes that match an entry. The signed-in proof retry (:814-834) is per entry: a stale redirect or a missing proof deletes that entry's state file, signs in that entry again, opens a new context for that entry, and retries the shot once. Proof settings (`signed_in`, `signed_in_phone`, `open`) are read from the shot's entry (:636-638).
- Entry with no `--sign-in` and no config `sign_in`: `no sign-in config` as now (:772).

**4. Docs in the script.** Header comment (:4-22), `USAGE` (:60-67) and the config key line list the two flags and the `sign_in` list.

### `playbooks/factory.md`

All three edits are in stage 5 and stage 6 prose, so `check-playbooks.mjs` anchors do not change (the edits add text and do not rewrite quoted bundled steps).

1. After the "UI gate" bullet (:152), add a "Frontend smoke gate" bullet. It says, in this order:
   - It applies when the project file has a `### Frontend smoke captures` section. The trigger is `capture-ui.mjs detect --files - --glob <each glob of that section>` over `git -c core.quotepath=false diff --name-only origin/main...HEAD`. `detect` derives no routes from PHP files, so the routes come from the module map in that section.
   - On a hit, capture the mapped pages with `capture --project <frontend worktree> --sha-from <worktree being served> --repo <this repo>` for `before` (served from the merge-base worktree) and `after` (served from the branch worktree), then `compose`.
   - Add the gate row `frontend-smoke` (gate, command, exit code, result). Its result comes from the per-shot results in the manifest, like `ui-capture`: a console error or failed request that the before shot did not have is a `fail`, and it counts toward the three fix rounds. Not exercised is not a failure and goes in the merge assessment.
   - On-purpose break: a backend PR cannot fix the frontend. When the approved plan says the API change breaks a frontend page on purpose (behind the api-versions gate, with a frontend follow-up issue), the run keeps the `fail` row, does not count it as a fix round, opens the PR, and says so under `## Merge assessment`: `Frontend smoke fails on purpose: <page>, follow-up <repo>#<n>.`
2. Stage 6 Trial merge mode bullet (:162), the `ui` input: add that `ui.changed` is true when the UI gate's `detect`, the admin `detect` or the frontend smoke trigger fired, and that every smoke or admin shot reported as not exercised adds to `ui.not_exercised`, so the PR hands over.
3. Stage 5 UI gate bullet (:152) and stage 2 (:140): one sentence each that `capture` takes `--sha-from`, `--playwright-from` and a `sign_in` list, pointing to the script header. Kept to one sentence each.

### `README.md`

Lines 143-146 say capture-ui "loads Playwright from the project worktree". Add "or from `--playwright-from`" and one clause for `--sha-from` and the `sign_in` list.

### What "the frontend smoke trigger" is

Per the design note, Gate and trial merge mode and Frontend smoke captures: `capture-ui.mjs detect --files - --glob ...` over the branch diff against `origin/main`, with the globs listed in a `### Frontend smoke captures` section of the backend `.factory/playbook.md` (`Codyssey/**/*Controller.php`, `Codyssey/**/*Resource.php`, `**/*-routes.php`; paths under `**/Tests/**` left out). It is the same `detect` command as the UI gate, with the globs replaced. No script change is needed for the trigger, except the `Tests` exclusion (open question 2).

## Tests added

All in `playbooks/scripts/capture-ui.test.mjs`, reusing `fakePlaywright`, `deps` and `capArgs`. The `deps` fake `gitInfo` ignores its argument today; the new tests use a fake that returns a different sha, branch and base_sha per dir, and a `loadPlaywright` that records the dir it was given. Existing tests are not edited.

| Test name | Asserts |
|---|---|
| `capture --sha-from writes the other repo's sha, branch and base_sha, and config and masks load from --project` | before shot has the sha-from repo's `sha`, `branch`, `base_sha`; `readConfigText` was called with `--project`; masks reach `screenshot`; `project_sha` is the `--project` repo's sha |
| `capture without --sha-from writes no project_sha key` | manifest entry keys equal today's set |
| `capture --sha-from with an unreadable repo records every shot not-exercised` | reason `sha-from unreadable`, exit 0, no PNG |
| `capture --playwright-from loads Playwright from that folder, config still from --project` | `loadPlaywright` got the folder; `readConfigText` got `--project` |
| `makeDeps().loadPlaywright resolves playwright from the folder it is given` | a temp folder with `node_modules/playwright/index.js` resolves; a folder without it rejects |
| `compose --playwright-from loads Playwright from that folder` | same for `cmdCompose` |
| `parseArgs accepts --sha-from and --playwright-from where documented` | capture takes both, compose takes `--playwright-from`, detect and markdown refuse both, a missing value is a `UsageError` |
| `config: sign_in list is validated entry by entry` | valid list parses; empty list, missing prefix, duplicate prefix, `//x`, `/a/`, `/a?b`, a bad entry field (`sign_in[1].env_email`) are `UsageError`s; `prefix` in a single object is rejected; the object form still parses |
| `sign_in list: longest matching prefix picks the entry` | `/admin/users` uses `/admin`, `/admin/reports` with prefixes `/admin` and `/admin/reports` uses the longer; `/administrator` matches neither; query ignored |
| `sign_in list: each entry keeps its own auth state file` | two entries create `auth/state-<slug>.json` for each prefix, 0600, with their own meta and their own credentials; a second run reuses both without filling |
| `sign_in list: a route that matches no prefix does not sign in` | no fill, no state file, context opened without `storageState`, result `pass` |
| `sign_in list: a stale entry is replaced alone` | a redirect to one entry's sign-in page deletes only that entry's file and signs only that entry in again |
| `sign_in list: a failing entry marks only its own shots` | the other entry's shots still run, reason `sign-in failed` on the failed entry's shots |
| `sign_in list: the signed-in proof comes from the shot's entry` | the proof selector and `open` button of each entry are used |
| `sign_in object behaves as before` | `--sign-in` with an object writes `auth/state.json`, signs in every route, and a failed sign-in fills every shot (the existing sign-in and stale-auth tests keep passing unedited) |
| `onSignIn with a list is true on any entry's sign-in path` | exported function, object case unchanged |

## Acceptance checks, as commands

From the worktree root at the head commit, clean tree.

| # | Issue criterion | Command | Pass |
|---|---|---|---|
| 1 | New `node --test` cases pass | `node --test playbooks/scripts/capture-ui.test.mjs` | exit 0, 115 existing plus the new tests, 0 fail |
| 1a | `--sha-from` | `node --test --test-name-pattern='sha-from' playbooks/scripts/capture-ui.test.mjs` | every sha-from test runs and passes (read the `tests` count in the summary, because node exits 0 when a pattern matches nothing) |
| 1b | `--playwright-from` | `node --test --test-name-pattern='playwright-from|resolves playwright' playbooks/scripts/capture-ui.test.mjs` | every playwright-from test runs and passes |
| 1c | `sign_in` list and object | `node --test --test-name-pattern='sign_in' playbooks/scripts/capture-ui.test.mjs` | the list and object tests run and pass |
| 2 | Same manifest without the new flags | the existing 115 tests unedited (`git diff origin/main -- playbooks/scripts/capture-ui.test.mjs` shows only added lines) plus `capture without --sha-from writes no project_sha key` | diff has no removed test lines |
| 3a | `frontend-smoke` row | `grep -nF 'frontend-smoke' playbooks/factory.md` | at least the row definition and its fix-round sentence |
| 3b | On-purpose-break rule and wording | `grep -nF 'breaks a frontend page on purpose' playbooks/factory.md` and `grep -nF '## Merge assessment' playbooks/factory.md` on the same bullet | both hit in the Frontend smoke gate bullet |
| 3c | Trial rules | `grep -nF 'ui.changed' playbooks/factory.md` and `grep -nF 'ui.not_exercised' playbooks/factory.md` | the frontend smoke trigger and admin `detect` are named on the `ui.changed` hit |
| 4 | Playbook still installs | copy the edited `factory.md` to a temp `$HOME/.agents/playbooks/` and run `HOME=$T node <pstack>/skills/poteto-mode/scripts/check-playbooks.mjs $T`, as plan 141 did | exit 0 |
| 5 | Recipe gates | the 15 checks in `.factory/recipe.yml` | all exit 0 |

## Diagrams

Triggers fired: a flow across two or more modules or repos (one backend run captures from the frontend worktree, takes SHAs from the backend worktree and loads Playwright from the frontend), and new transitions on a status (the `frontend-smoke` gate row can now end in a kept `fail` that opens the PR instead of a fix round). Not fired: two or more actors (the run and the owner are unchanged, and the browser is not an actor), a new external system or journey.

```mermaid
sequenceDiagram
    participant R as Backend run
    participant C as capture-ui.mjs
    participant B as Backend worktree
    participant F as Frontend worktree
    participant P as Playwright
    participant E as Evidence dir
    R->>C: smoke: capture --repo backend --project F --sha-from B
    R->>C: admin: capture --repo backend --project B --playwright-from F
    C->>F: read .factory/ui-capture.json at origin/main, masks, .env
    C->>B: git rev-parse HEAD, branch, merge-base (sha, branch, base_sha)
    C->>F: createRequire(F/package.json)('playwright'), default or --playwright-from
    F-->>C: Playwright
    C->>P: launch, sign in per sign_in entry, shoot pages
    P-->>C: png, console errors, failed requests
    C->>E: manifest.json entry (sha from B, project_sha from F)
    R->>C: compose --project B --playwright-from F
    C->>E: compare entries
    R->>E: read per-shot results, write the frontend-smoke gate row
```

```mermaid
stateDiagram-v2
    [*] --> Captured: after shots taken
    Captured --> Pass: no new errors against the before shot
    Captured --> NotExercised: capture failed or skipped
    Captured --> Fail: new console error or failed request
    Fail --> FixRound: plan has no on-purpose break
    FixRound --> Captured: push a fix and capture again
    FixRound --> GaveUp: third fix round still fails
    Fail --> KeptFail: plan says the API change breaks the page on purpose
    KeptFail --> PROpen: PR opened, Merge assessment says so
    Pass --> PROpen
    NotExercised --> PROpen: counted in ui.not_exercised
    PROpen --> [*]
    GaveUp --> [*]
```

A second diagram for the `sign_in` per-prefix choice is not drawn: it adds no trigger, and the longest-prefix rule is in the Change section.

## Out of scope

- The per-port lock in `dev-server.mjs` (separate issue).
- Backend `.factory/playbook.md` and `.factory/ui-capture.json` (issues in codysseydev/codyssey).
- Deriving frontend routes from PHP files in `detect`. Routes come from the module map in the backend playbook.
- Showing `project_sha` in `markdown` or copying it to `compare` entries.
- Any change to `trial-decision.mjs`. Its `ui` input already carries the data.
- A `--sha-from` for `compose` (it reads git only as a fallback for entries without a sha).
- Event model and brain vault. Skip, no journey for internal tooling, as in the #29, #43 and #64 plans. The vault's journey files (`Architecture/event-model-generator/f*.py`) hold Codyssey product journeys, and the factory pipeline is the hand-drawn Software Factory Pipeline whiteboard, which `wb.py` does not generate. No board needs syncing.

## Open decisions

1. `compose --playwright-from`. Chosen: add the flag to `compose` too, because admin runs have no Playwright in `--project`. Alternative: capture only (the issue's literal text), and a follow-up for `compose`. 
2. The `**/Tests/**` exclusion. The design note leaves test paths out of the smoke trigger, but `detect --glob` has no way to exclude: `globToRegex` and `UI_EXCLUDES` (:42) are fixed (`**/*.test.*`, `**/*.stories.*`). Chosen: do nothing here, and let the backend playbook issue pick globs narrow enough. Alternatives: add `**/Tests/**` to `UI_EXCLUDES` (one line, changes `detect` for every repo, no known frontend path hit); add a repeatable `--exclude` flag to `detect`.
3. A `/` prefix in a `sign_in` list. Chosen: allowed, it matches every route and the longest prefix still wins, so `/` plus `/admin` expresses "frontend login everywhere, admin login under /admin". Alternative: forbid it, so a list only signs in the listed areas.
4. `project_sha` for unreadable `--project` git when `--sha-from` is set. Chosen: write `project_sha: null`, no failure. Alternative: treat it like an unreadable `--sha-from`.

## Gates

```sh
node --test playbooks/scripts/capture-ui.test.mjs
```

Plus every check in `.factory/recipe.yml` at the head commit, and `check-playbooks.mjs` on a temp copy of the edited `factory.md`.

## Implement

One delegate in one worktree (`factory/168`), three files plus the README line: `capture-ui.mjs`, `capture-ui.test.mjs`, `factory.md`, `README.md`. Write the failing tests first, section by section (sha-from, playwright-from, sign_in list), then the code. By the repo's tier rule this is tier 3 (a script and its test). Trusted-commands flag: none, since neither `.factory/recipe.yml` nor `.factory/playbook.md` changes.
