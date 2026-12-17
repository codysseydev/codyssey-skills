# Plan for #56, link project briefs 16 to 30 and extend the domain-correctness family

Issue codysseydev/codyssey-skills#56. Base origin/main ece1145 (includes #55 as PR #356). Kind: feature.

Estimate: not known until the mapping is done. This plan is written before the mapping, so the figure below is a range built from batch 1. Expect about 900 to 1500 changed lines, tests included, and a plan file of about 300 lines. The basis is under Verification. The split check was waived for #55 by owner decision 14; nobody has waived it for #56, so it is open question 1.

## Goal

Each rule-shaped idea in briefs 16 to 30 of the published Codyssey project briefs ends in exactly one place: linked as a `sources` entry on the catalog rule it backs, merged into an existing `domain-correctness` candidate as a source, proposed as a new `status: candidate` entry (DC-044 onward), listed as a departure from an active rule, listed as a rewording item, deferred to a follow-up issue, or listed with the reason it yields nothing. No active entry's `keyword`, `rule` or `items` changes, and no existing DC candidate's `rule` text changes, without the owner's decision.

## Batch boundary

The issue body says "The next 14 briefs, same rules as #55". The owner's boundary comment on #56 of 2026-12-13 supersedes it: this issue takes briefs 16 to 30 in publish order, five whole themes (Courier, Food delivery, Field service, Creator memberships, Meal subscriptions), because 14 would split a theme. Briefs 31 to 42 stay with #57. This PR reads nothing from the scheduled briefs.

## Owner decisions (2026-12-17)

1. Batch: briefs 16 to 30 in publish order, five whole themes, per the boundary comment on #56 (2026-12-13): Courier, Food delivery, Field service, Creator memberships, Meal subscriptions.
2. Carried over unchanged from PR #356, by the owner's answer of 2026-12-17. The wording below is the PR #356 body's wording, shortened only where marked.
   - Decision 2 (candidate bar): "the #54 candidate bar: firm and borderline ideas become candidates, style heuristics and one-project business rules are dropped, ideas that change an active entry go to a rewording issue".
   - Decision 3 (link bar): "the strict link bar" with "a brief is linked only where it states the rule's point or shows a before and after fix". Weak links are flagged, not dropped.
   - Decision 4 (plan archive): "the plan is archived in this PR". For #56 the last commit before the gates is `chore(factory): archive the #56 plan`.
   - Decision 8 (overlaps): "link only and gaps only, with no `lane_note` or `duplicate_of`".
   - Decision 9 (link form): "`<Title> <URL>`".
   - Decision 10 (follow-ups): "new departures go to one issue, new rewordings to one issue, repeats of open items to a comment". A repeat of a closed issue's settled item is checked against that decision and listed in the PR.
   - Decision 13 (scope): "every candidate takes `scope: php-core`, so it renders into its own family reference".
   - Decision 15 (candidates): "near-duplicates merged, drafts trimmed to what the kept briefs state, disagreements between briefs left as open questions".
   - Decision 17 (weak links): "PHP-059 links dropped and other weak links flagged".
   - Decision 18 (Symfony twins): "Symfony twins linked", where a stack-neutral brief states the shared point.
3. New DC candidates go in now, numbered DC-044 onward. A batch 2 idea that is a near-duplicate of DC-001 to DC-043 is merged into that entry: the brief is added to its `sources`, its `rule` text is not changed, and any wording the new brief suggests goes to #368 as a comment.
4. A batch 2 item that repeats an open item of #350, #351, #354, #355 or #368 becomes one comment per issue there, with the batch 2 brief links. Only new items go to new follow-up issues.
5. Label `needs-pr-read` at PR open. The owner decides each candidate in the PR before the merge (the candidate review in the #56 body), and the run then applies the decisions.

Decisions 5, 6, 7 and 11 of #356 are met by the existing state (family home, name and prefix, candidate-only stage, label). Decisions 12 and 14 to 16 and 19 to 22 are not carried; the open ones are in the questions at the end.

## Measured on origin/main ece1145

- Codyssey MCP `get_project_brief`, read 2026-12-17: all 15 briefs have `status: published`, `published: true`, `access_level: free` and `is_preview: false`. The brief object has no `url` field (its keys are `access_level, architectural_constraints, architectural_walkthrough, author, business_problem, client_persona, deliverables, description, difficulty, estimated_effort, id, image, is_preview, member_enrollment, non_goals, phases, prerequisites, preview_reason, publish_date, published, requirements, scaffold_hints, slug, status, summary, title`). The URL below is `https://codyssey.dev/projects/<slug>`, the form batch 1 used, and every URL answers HTTP 200 (`curl -s -o /dev/null -w '%{http_code}'`). Titles and dates are the MCP `title` and `publish_date` fields. Publish dates are 2026-11-12 (briefs 16 to 18), 2026-11-19 (19 to 21), 2026-11-26 (22 to 24), 2026-12-03 (25 to 27) and 2026-12-10 (28 to 30).
- Catalog counts, from a script over `kanon/catalog/*.json` without `families.json` and `schema.json`: 805 rule entries, 722 active, 82 candidate (39 php-core candidates from before plus the 43 DC), 1 deprecated. The highest DC ID is DC-043; DC-044 is the first free number. The seven section headings of `kanon/php-kanon/references/domain-correctness.md` (lines 7 to 19) are Time and calendars, Races and claims, Holds, Retries and keys, Ordering and events, Money arithmetic and records, Ledgers and reconciliation.
- `sources` strings containing `/projects/`: 287, which is the 95 links on 21 existing entries plus the 192 candidate sources of batch 1 on the DC entries. None contains a batch 2 slug (0 matches for the 15 slugs).
- `kanon/catalog/families.json` has 34 rows. `kanon/scripts/catalog.test.mjs:831` pins `families.length` at 34. No new family is created in #56, so `families.json`, the php-kanon `SKILL.md` mention and that pin do not change. No test pins the count of DC entries or of candidates (a search of the kanon test files for 805, 43 and 82 finds only an unrelated `orchId(43)` at `catalog.test.mjs:808`).
- If batch 2 needs a new `##` section in the DC family: `catalog.mjs:251` to `:252` writes `## <heading>` for every section of the family file, with no check for entries, and `:257` skips every candidate when listing rules. So a new section renders its heading into `kanon/php-kanon/references/domain-correctness.md` even with no active entry. `baseFixtureProblems` (`catalog.test.mjs:687`) compares the rendered family with `kanon/scripts/fixtures/domain-correctness.base.md` (comparison at `:707` to `:713`), so the heading must also be added to that fixture or the test fails. Per new section the change is the section object in `domain-correctness.json`, one heading line in the generated reference and one in the base fixture. No section is created by this plan; whether to allow one is open question 3.
- Overlap and render facts from #55 still hold at ece1145: candidates are skipped by the reference body (`catalog.mjs:257`) and by `detect.json` (`:175`), and `sources` on a family without `render_notes` never reach a reference.
- Open follow-ups at ece1145, all OPEN: #350 (insight departures), #351 (insight rewordings), #354 (9 rewording items from briefs 1 to 15), #355 (20 out-of-topic ideas) and #368 (the 43 DC decisions).
- Recipe: `.factory/recipe.yml` has 1 setup step (`kanon-compile-deps`) and 22 checks. The catalog ones are `kanon-catalog-check` (`catalog.mjs check --base origin/main`) and `kanon-catalog-tests`; `kanon-compile-prove` needs the network.

## Briefs in scope

Briefs 16 to 30 in publish order. Within one release date the catalog gives no tie order, so each theme is listed advanced, intermediate, beginner. The short name is used in every table.

| # | Theme | Level | Title | Published | Short name | URL | HTTP |
|---|---|---|---|---|---|---|---|
| 16 | Courier | advanced | Build a Parcel Delivery Network | 2026-11-12 | Parcel network | https://codyssey.dev/projects/build-a-parcel-delivery-network | 200 |
| 17 | Courier | intermediate | Build a Same-Day Courier Service | 2026-11-12 | Courier service | https://codyssey.dev/projects/build-a-same-day-courier-service | 200 |
| 18 | Courier | beginner | Build a Delivery Log for a One-Van Courier | 2026-11-12 | Delivery log | https://codyssey.dev/projects/build-a-delivery-log-for-a-one-van-courier | 200 |
| 19 | Food delivery | advanced | Build a Food Delivery Platform | 2026-11-19 | Food platform | https://codyssey.dev/projects/build-a-food-delivery-platform | 200 |
| 20 | Food delivery | intermediate | Build a Delivery Desk for a Pizzeria | 2026-11-19 | Pizzeria desk | https://codyssey.dev/projects/build-a-delivery-desk-for-a-pizzeria | 200 |
| 21 | Food delivery | beginner | Build a Lunch Order Book | 2026-11-19 | Lunch book | https://codyssey.dev/projects/build-a-lunch-order-book | 200 |
| 22 | Field service | advanced | Build a Field-Service Operations Platform | 2026-11-26 | Field platform | https://codyssey.dev/projects/build-a-field-service-operations-platform | 200 |
| 23 | Field service | intermediate | Build an Offline Job System for a Plumbing and Heating Firm | 2026-11-26 | Plumbing offline | https://codyssey.dev/projects/build-an-offline-job-system-for-a-plumbing-and-heating-firm | 200 |
| 24 | Field service | beginner | Build a Diary and Job Sheet for a One-Van Electrician | 2026-11-26 | Electrician sheet | https://codyssey.dev/projects/build-a-diary-and-job-sheet-for-a-one-van-electrician | 200 |
| 25 | Creator memberships | advanced | Build a Creator Community Platform | 2026-12-03 | Creator platform | https://codyssey.dev/projects/build-a-creator-community-platform | 200 |
| 26 | Creator memberships | intermediate | Build a Paid Membership Site | 2026-12-03 | Membership site | https://codyssey.dev/projects/build-a-paid-membership-site | 200 |
| 27 | Creator memberships | beginner | Build a Supporters-Only Library | 2026-12-03 | Supporters library | https://codyssey.dev/projects/build-a-supporters-only-library | 200 |
| 28 | Meal subscriptions | advanced | Build a Meal Subscription Platform | 2026-12-10 | Meal platform | https://codyssey.dev/projects/build-a-meal-subscription-platform | 200 |
| 29 | Meal subscriptions | intermediate | Build a Meal-Prep Ordering System for a Small Kitchen | 2026-12-10 | Meal-prep kitchen | https://codyssey.dev/projects/build-a-meal-prep-ordering-system-for-a-small-kitchen | 200 |
| 30 | Meal subscriptions | beginner | Build a Weekly Dinner-Box Order Sheet | 2026-12-10 | Dinner box | https://codyssey.dev/projects/build-a-weekly-dinner-box-order-sheet | 200 |

All 15 are `published` and `access_level: free`. The brief texts are not copied anywhere in this plan or in the PR; only the title, URL, date and status are recorded.

## Method

Nothing below has run yet. The sections describe the method and the outputs the PR will carry. Counts are filled in at the PR, not here.

### Mapping

Five mapper subagents run in parallel, one per theme (three briefs each). Each reads its three briefs through `get_project_brief` and writes `issue56-map-<theme>.tsv` into the shared notes folder, with the batch 1 columns: `brief_slug, brief_title, brief_url, section, idea, verdict, entry_ids, strength, keyword, family, scope, draft_rule, check_idea, overlaps, firmness, reason, open_question, framework_claim`. Each mapper gets one catalog index with the id, family, scope, keyword, status and full rule text of every active entry and of DC-001 to DC-043, the open items of #350, #351, #354, #355 and #368, and the bars of decisions 2, 3, 8, 15, 17 and 18 (decision 3 of 2026-12-17 for merges). Verdicts: link, merge into DC, candidate, departure, rewording, repeat of an open item, out of topic, no yield with a reason class. Mappers report open decisions back; they decide nothing.

### Strict re-check

Fresh subagents, one per theme, see the pairs and the brief but not the mappers' reasoning. They drop any pair where the brief does not teach the rule, or where the brief's sample breaks the rule (a small sample break stays unlinked and is listed, no departure). Output `issue56-strict-<theme>.tsv` with columns `row_no, brief_slug, entry_or_draft, first_verdict, recheck, reason, evidence`. Candidate drafts are re-checked the same way as links.

### Link outcomes

Links are `sources` strings `<Title> <URL>` appended to the entries they back, after any existing `sources`, with the title as the MCP returns it. A merge into DC-001 to DC-043 uses the same form. Symfony twins get the link where a stack-neutral brief states the shared point (decision 18). No PHP-059 link is added (decision 17). The PR carries a linked-entries table (entry, status, briefs, weak flags) like #356's. Weak links are flagged, not dropped.

Not linked and listed in a PR comment, with the class of each row: strict drop, first-pass drop, owner decision 17, rewording, departure, sample break with no departure, draft contradicted by a brief.

### Candidate outcomes

New candidates go to `kanon/catalog/domain-correctness.json`, numbered DC-044 onward, each `status: candidate`, `scope: php-core`, one draft `checks` item (`tool` `review` or `grep`, `status: draft`), the brief links as `sources`, and a keyword the first pass proposes. An idea goes into an existing section when it fits one of the seven; a fit with none is open question 3. Drafts follow decision 15: near-duplicates merged, text trimmed to what the kept briefs state, disagreements between briefs stated as open questions. The PR holds a candidate table (ID, section, keyword, rule, check idea, sources, open question) in comments, as #356 did.

A brief idea that matches DC-001 to DC-043 is merged: the brief goes into that entry's `sources`, the `rule` text stays, and wording the brief suggests goes to #368 as a comment.

### Follow-up outcomes

- Repeats of open items (#350, #351, #354, #355, #368): one comment per issue with the batch 2 brief links (decision 4).
- New rewording items: one new issue, one decision each.
- New departures: one new issue (not needed if every departure is settled by an earlier decision, as in #55, where #204 items 10 and 13 settled both).
- New out-of-topic ideas that do not repeat #355: question 2.
- Repeats of a closed issue's settled item: checked against that decision and listed in the PR only.
- No yield: listed in a PR comment per brief with a reason class (project-specific business rule, process advice, UI or product requirement, other, already covered, tool choice or scope limit).

## Build

1. Append the `sources` strings to existing entries (links only: no `keyword`, `rule`, `items`, `checks` or `status` change).
2. Add the merge sources to DC entries.
3. Add DC-044 onward to `domain-correctness.json`.
4. `node kanon/scripts/catalog.mjs generate`, then `check`. With every new entry a candidate, `generate` leaves `detect.json` and every other reference unchanged and leaves `domain-correctness.md` unchanged unless a section is added.
5. Wiring: none in the build commit. `FRAMEWORK_FAMILIES`, `family-routes.json`, `STACKS`, the standards-discovery lists, the SKILL.md tables and the pins in `catalog.test.mjs` and `findings.test.mjs` stay as they are, because the family is already registered and #356 merged it candidate-only.

## Decisions commit (only if a DC entry becomes active)

After the owner's candidate decisions in the PR: revert the archive commit, apply the decisions, then archive again with the same subject. A new batch 2 candidate that the owner turns active is a status change in the family file plus a regenerated `domain-correctness.md` and fixture lines (about 4 lines per active entry). If the family has no active entry yet at that point, that commit also carries the full wiring listed in #368 (`findings.mjs` `FRAMEWORK_FAMILIES` and its pins, `family-routes.json`, `STACKS` in `kanon-compile/scripts/shared.mjs`, `check-overlay.py` lists and their pins, the golden standards report, `fan-out.md`, the SKILL.md files and `README.md`). If #368 has already landed that wiring, the commit holds only the status changes, the regenerated reference and the fixture lines. Which of the two applies depends on the merge order in open question 5.

## Steps

1. Plan commit: `docs(factory): plan #56, link briefs 16 to 30`, pushed on `claude/sad-chandrasekhar-820d1c`. The branch merges origin/main if main moves; it never rebases.
2. Approval record: `docs(factory): record plan approval for #56`.
3. Mapping and strict re-check (the method above), then the build commit: `feat(kanon): link briefs 16 to 30 and extend the domain-correctness family (#56)`.
4. Archive commit, last before the gates: `chore(factory): archive the #56 plan`. The PR body links the plan at the plan commit's sha.
5. Gates (below), the PR with the label `needs-pr-read`, the PR comments, the follow-up issues and the comments on #350, #351, #354, #355 and #368.
6. After the owner's candidate decisions: the decisions commit above, the gates again, archive again. Merge only on the owner's word.

## Verification

- `node kanon/scripts/catalog.mjs generate`, then every check in `.factory/recipe.yml` locally (the `kanon-compile-deps` setup and 22 checks), including `kanon-catalog-check`, `kanon-catalog-tests`, `kanon-pr-audit-tests`, `kanon-codebase-audit-tests`, `kanon-drift-tests`, `kanon-explain-tests`, `kanon-compile-tests`, `kanon-compile-prove` (needs the network) and `standards-discovery-tests`.
- `factory/factory-onboard/scripts/prove-recipe.py` from a clean clone at the pushed head.
- A read-only script compares every pre-existing entry in `kanon/catalog/*.json` with origin/main and shows that only `sources` changed on them, that every new `sources` string is `<Title> <URL>` for one of the 15 briefs, that no existing DC `rule` text changed, and that every new entry is a candidate with `scope: php-core` and at least one source.
- Every linked URL equals `https://codyssey.dev/projects/<slug>` and answers 200, every title matches the MCP `title`, and all 15 briefs are still `published` on the day of the PR.
- `git diff origin/main -- kanon` shows no change to `detect.json`, no new rule line in any reference, and no change to `families.json`.
- Tier 3 (the change touches `kanon/catalog/*.json`): one independent diff review on the default model. No Kanon audit (no PHP in the repo). No diagram, event model or board: internal data change.

Estimate basis, from batch 1: a DC candidate costs about 21.5 changed lines in the JSON (923 lines for 43 entries), and a link about 1.3 lines (137 lines for 95 links including the new-array and comma lines). Batch 2 is a range of 60 to 100 links (80 to 135 lines) and 15 to 40 new candidates (320 to 860 lines), plus merge sources, the plan file (about 300 lines) and, per new section, about 10 lines. The decisions commit is about 60 lines of wiring if the family is still unwired, and about 4 lines per entry turned active. No test or fixture line changes in the build commit unless a section is added.

## Out of scope

- Briefs 31 to 42 (#57).
- Acceptance-criteria extraction (the vault note keeps it beside the catalog).
- Rule wording, keyword or `items` changes to active entries, and `rule` changes to DC candidates (wording suggestions go to #368 or the rewording issue).
- Any change to `kanon/kanon-compile/`, `kanon/scripts/` or the audit wiring in the build commit.
- Lifting rules to `language-agnostic` (decision 13).
- A new family, and so any change to `families.json`, the php-kanon `SKILL.md` or the pin at `catalog.test.mjs:831`.

## Open questions for the owner

Recommendation first in each.

1. Split check. One PR as in #55 (recommended: the links, the candidates and the merges share one catalog change and one set of gates), or split by theme or by links against candidates. #55 had decision 14 waiving the check; for #56 the waiver was not asked. `.factory/playbook.md` holds no size threshold that I could find by searching for "split", so the line count that triggers the check is not stated there.
2. New out-of-topic ideas (not repeats of #355). One new follow-up issue that decides their families and scope, as #355 did (recommended), or a comment adding them to #355.
3. New DC sections. Allowed when an idea fits none of the seven existing sections (recommended; each costs a section object, a heading in the generated reference and a heading in the base fixture), or fit every idea into the seven. Candidate topics likely to ask for one are offline sync and merge, recurring billing, and access windows; none is created before the mapping shows the need.
4. Single-brief keywords. Decision 21 of #356 made DC-004, DC-014, DC-026, DC-028 and DC-030 SHOULD and DC-041 SHOULD NOT because one theme or one brief backed them. Draft a batch 2 candidate as SHOULD when only one theme backs it, MUST only for firm ideas stated in two or more themes (recommended), or draft as the first pass proposes and let the owner set it in the PR.
5. Order against #368. #368 will edit `domain-correctness.json` (status, wording, removals) while this PR adds entries and sources to the same file. Merge #56 first, with all new entries still candidates, and take the #368 decisions on top (recommended: the file stays candidate-only, so no wiring is needed here), or settle #368 first and rebase this PR. A merge source on a DC entry that #368 later rejects is removed with it.
6. URL form. The `get_project_brief` object has no `url` field, so decision 9's "URL from the Codyssey MCP" cannot be read from it. Use `https://codyssey.dev/projects/<slug>` as in batch 1 (recommended; all 15 answer 200), or take the URL from another MCP tool.
7. Briefs 28 to 30 (published 2026-12-10) and every other brief are re-read on the day of the PR. If a title or status changed, relink with the new value (recommended) or stop and ask.
