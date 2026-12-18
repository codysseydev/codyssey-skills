# Plan for #57, link project briefs 31 to 42 and extend the domain-correctness family

Issue codysseydev/codyssey-skills#57. Base origin/main 6fd66bd (includes #56 as PR #376). Kind: feature.

Estimate: not known until the mapping is done. This plan is written before the mapping, so the figure below is a range built from batches 1 and 2. Expect about 700 to 1300 changed lines, tests included, and a plan file of about 190 lines. The basis is under Verification. The split check was waived for #55 and #56; the owner waived it for #57 by carrying #376 decision 6 over (decision 3 below).

## Goal

Each rule-shaped idea in briefs 31 to 42 of the Codyssey project briefs ends in exactly one place: linked as a `sources` entry on the catalog rule it backs, merged into an existing `domain-correctness` candidate as a source, proposed as a new `status: candidate` entry (DC-073 onward), listed as a departure from an active rule, listed as a rewording item, deferred to a follow-up issue, or listed with the reason it yields nothing. No active entry's `keyword`, `rule` or `items` changes, and no existing DC candidate's `rule` text changes, without the owner's decision. Nothing turns active in this PR.

## Batch boundary

The issue body says "the last 14 briefs". The owner's boundary comment on #57 of 2026-12-13 supersedes it: this issue takes briefs 31 to 42 in publish order, four whole themes (Affiliate and referral, Translation, Cold chain, Wallets and remittance), 12 briefs, because 14 would split a theme. Three of the 12 are published (2026-12-17). Nine are scheduled for 2027-01-07, 2027-01-14 and 2027-01-21: their public pages show a "Coming" placeholder and the Codyssey MCP returns no body for them, so their text comes from the vault copy (`Content/Projects/<Title>/`) until each publishes.

## Owner decisions (2026-12-18)

1. Activation: #376 precedent. Decisions in #57 keep, reword or reject a candidate; nothing turns active and no audit wiring lands; activation stays in #368.
2. Scheduled briefs: map all 12 now, using the vault text for the nine scheduled ones. Open the PR, re-read each brief through the Codyssey MCP once it is published, and merge after 2027-01-21 (matches #376 decision 12).
3. All #376 decisions carry over as a bundle: the #356 bars, the plan archived in the PR, `<Title> <URL>` links, near-duplicates of DC-001 to DC-072 merged as sources with wording to #368, keyword rule 9, a new DC section only when nothing fits, `scope: php-core`, one PR with the split check waived, label `needs-pr-read`, and the follow-up routing (new issues for rewordings, departures and out-of-topic ideas; repeats as comments on #354, #355, #368, #377, #378 and #379). New candidate IDs start at DC-073; DC-050, DC-065 and DC-069 stay retired.
4. Batch: briefs 31 to 42 (12 briefs, four whole themes), per the owner's boundary comment on #57 of 2026-12-13. The body's "14" is superseded.

#376 decisions 1 to 33 carry over (decision 3 above). The ones that shape the method, in short form:

- #356 decision 2 (candidate bar): firm and borderline ideas become candidates, style heuristics and one-project business rules are dropped, ideas that change an active entry go to a rewording issue.
- #356 decision 3 (link bar): a brief is linked only where it states the rule's point or shows a before and after fix. Weak links are flagged, not dropped.
- #356 decision 4: the plan is archived in the PR (`chore(factory): archive the #57 plan`, last commit before the gates).
- #356 decision 8: link only and gaps only, with no `lane_note` or `duplicate_of`. Decision 9: link form `<Title> <URL>`. Decision 13: every candidate takes `scope: php-core`.
- #356 decision 15: near-duplicates merged, drafts trimmed to what the kept briefs state, disagreements between briefs left as open questions. Decision 17: PHP-059 links dropped, other weak links flagged. Decision 18: Symfony twins linked where a stack-neutral brief states the shared point.
- #376 decisions 6 to 12: one PR with the split check waived; new out-of-topic ideas that do not repeat a #355 item go to one new issue; a new DC section only when an idea fits none of the existing ones; draft keywords SHOULD or SHOULD NOT when one theme backs a candidate, MUST or MUST NOT only for firm ideas stated in two or more themes; the owner sets each keyword in the PR; the PR merges with every new entry still a candidate and no audit wiring; link URL `https://codyssey.dev/projects/<slug>`; every brief re-read on the day the PR opens, a changed title relinked and noted, a brief no longer published dropped and listed.
- #376 decisions 13 to 28 and 29 to 30 are the batch 2 rulings. They apply as precedent for the same case, not as fixed outcomes: sample breaks stay unlinked and each gets one #368 wording line (21); a request-supplied time with the real clock as fallback does not contradict PHP-041 (18); links that exist only through a re-checker reclass stay flagged weak (25); a merged candidate takes the lowest firmness of its sources (26); DC-043 links on non-money subjects stay flagged weak (20).
- #376 decisions 31 to 33: decisions in the PR may keep, reword or reject a candidate; nothing turns active (31, restated as decision 1 here). Rejected IDs are retired and never reused; no renumbering (33).

## Measured on origin/main 6fd66bd

- Codyssey MCP `get_project_brief`, read 2026-12-18, one brief at a time with a title check on each answer. Three briefs have `status: published`, `published: true`, `access_level: free` and `is_preview: false` (publish date 2026-12-17): 12, 6 and 3 phases. Nine have `status: scheduled`, `is_preview: true`, `preview_reason: not_yet_published`; their `client_persona`, `business_problem`, `requirements`, `non_goals`, `deliverables`, `architectural_constraints`, `architectural_walkthrough` and `prerequisites` are null, `phases` and `scaffold_hints.phases` are empty, and only `title`, `summary`, `description`, `difficulty`, `estimated_effort` and `publish_date` carry text. The brief object has no `url` field. The URL below is `https://codyssey.dev/projects/<slug>`.
- Every URL answers HTTP 200 (`curl -s -o /dev/null -w '%{http_code}'`, 2026-12-18). The three published pages show the brief title. The nine scheduled pages show a "Coming <date>" title: "Coming Jan 7, 2027" (Translation), "Coming Jan 14, 2027" (Cold chain) and "Coming Jan 21, 2027" (Wallets). A 200 on a placeholder does not prove the brief is published; the MCP `status` does.
- Catalog counts, from a script over `kanon/catalog/*.json` without `families.json` and `schema.json`: 831 rule entries, 722 active, 108 candidate, 1 deprecated. The 108 candidates are 39 php-core candidates from before plus the 69 DC candidates.
- DC entries: 69 candidates, DC-001 to DC-072 without DC-050, DC-065 and DC-069. DC-073 is the first free number. The eight section headings of `kanon/php-kanon/references/domain-correctness.md` are, in order: Time and calendars, Races and claims, Holds, Retries and keys, Ordering and events, Money arithmetic and records, Ledgers and reconciliation, Availability and pausing.
- `sources` strings containing `/projects/`: 745 over 112 entries (502 on DC entries, 243 on 43 other entries). None contains any of the 12 batch 3 slugs (0 files match the 12 slug stems).
- `kanon/catalog/families.json` has 34 rows and `kanon/scripts/catalog.test.mjs:831` pins `families.length` at 34. No new family is created in #57, so `families.json` and that pin do not change.
- If batch 3 needs a new `##` section in the DC family: the section object goes in `domain-correctness.json`, and its heading goes in the generated `domain-correctness.md` and in `kanon/scripts/fixtures/domain-correctness.base.md`, because the base-fixture test compares them. No section is created by this plan; decision 3 allows one only when an idea fits none of the eight.
- Open follow-ups at 6fd66bd, all OPEN: #350, #351, #354, #355, #368, #377, #378 and #379.
- Recipe: `.factory/recipe.yml` has 1 setup step (`kanon-compile-deps`) and 23 checks. The catalog ones are `kanon-catalog-check` (`catalog.mjs check --base origin/main`) and `kanon-catalog-tests`; `kanon-compile-prove` needs the network.
- Text availability for mapping: the three published briefs are read in full through the MCP and also exist in the vault; the nine scheduled briefs exist only in the vault. The MCP and vault texts of the published briefs share about 84 to 91 percent of their 6-word runs; the rest is vault front matter, introduction and related-links blocks that the MCP does not return.

## Briefs in scope

Briefs 31 to 42 in publish order. Within one release date the catalog gives no tie order, so each theme is listed advanced, intermediate, beginner (12, 6 and 3 phases for the published theme; the vault `difficulty` for the others). The short name is used in every table.

| # | Theme | Level | Title | Published | Status | Short name | URL | HTTP |
|---|---|---|---|---|---|---|---|---|
| 31 | Affiliate and referral | advanced | Build an Affiliate Platform | 2026-12-17 | published | Affiliate platform | https://codyssey.dev/projects/build-an-affiliate-platform | 200 |
| 32 | Affiliate and referral | intermediate | Build a Creator Referral Program | 2026-12-17 | published | Referral program | https://codyssey.dev/projects/build-a-creator-referral-program | 200 |
| 33 | Affiliate and referral | beginner | Build a Referral Commission Tracker | 2026-12-17 | published | Commission tracker | https://codyssey.dev/projects/build-a-referral-commission-tracker | 200 |
| 34 | Translation | advanced | Build a Translation Marketplace | 2027-01-07 | scheduled | Translation marketplace | https://codyssey.dev/projects/build-a-translation-marketplace | 200 |
| 35 | Translation | intermediate | Build a Translator Escrow Desk | 2027-01-07 | scheduled | Escrow desk | https://codyssey.dev/projects/build-a-translator-escrow-desk | 200 |
| 36 | Translation | beginner | Build a Quote and Booking Tool for a Solo Translator | 2027-01-07 | scheduled | Quote tool | https://codyssey.dev/projects/build-a-quote-and-booking-tool-for-a-solo-translator | 200 |
| 37 | Cold chain | advanced | Build a Cold-Chain Telemetry Platform | 2027-01-14 | scheduled | Telemetry platform | https://codyssey.dev/projects/build-a-cold-chain-telemetry-platform | 200 |
| 38 | Cold chain | intermediate | Build a Cold Room Monitor | 2027-01-14 | scheduled | Cold room monitor | https://codyssey.dev/projects/build-a-cold-room-monitor | 200 |
| 39 | Cold chain | beginner | Build a Fridge Log for a Fish Stall | 2027-01-14 | scheduled | Fridge log | https://codyssey.dev/projects/build-a-fridge-log-for-a-fish-stall | 200 |
| 40 | Wallets and remittance | advanced | Build a Remittance Wallet Platform | 2027-01-21 | scheduled | Remittance wallet | https://codyssey.dev/projects/build-a-remittance-wallet-platform | 200 |
| 41 | Wallets and remittance | intermediate | Build a Study-Abroad Tuition Wallet | 2027-01-21 | scheduled | Tuition wallet | https://codyssey.dev/projects/build-a-study-abroad-tuition-wallet | 200 |
| 42 | Wallets and remittance | beginner | Build a Multi-Currency Cash Tracker | 2027-01-21 | scheduled | Cash tracker | https://codyssey.dev/projects/build-a-multi-currency-cash-tracker | 200 |

MCP answers on 2026-12-18: briefs 31 to 33 `published`, `free`, not preview; briefs 34 to 42 `scheduled`, `free`, `is_preview: true`, with the title matching the table. The brief texts are not copied anywhere in this plan or in the PR; only the title, URL, date and status are recorded.

## Method

Results and counts are added under Mapping result after the mapping. This section records the method and the outputs the PR carries.

### Mapping

Four mapper subagents run in parallel, one per theme (three briefs each): Affiliate and referral, Translation, Cold chain, Wallets and remittance. Each reads the private text of its three briefs from the shared notes folder (the MCP text for the three published briefs, the vault text for the nine scheduled ones) and writes `issue57-map-<theme>.tsv` there, with the batch 2 columns: `brief_slug, brief_title, brief_url, section, idea, verdict, entry_ids, strength, keyword, family, scope, draft_rule, check_idea, overlaps, firmness, reason, open_question, framework_claim`. Each mapper gets one catalog index with the id, family, scope, keyword, status and full rule text of every active entry and of DC-001 to DC-072, the open items of #350, #351, #354, #355, #368, #377, #378 and #379, and the bars carried over in decision 3. Verdicts: link, merge into DC, candidate, departure, rewording, repeat of an open item, out of topic, no yield with a reason class. Mappers report open decisions back; they decide nothing.

The scheduled briefs are mapped from the vault text now. After each release date (2027-01-07, 2027-01-14, 2027-01-21) the briefs of that date are re-read through the MCP, one at a time with a title check. Any change in a published text is re-mapped for the changed parts only and noted in the PR.

### Strict re-check

Four fresh subagents, one per theme, see the pairs and the brief but not the mappers' reasoning. They drop any pair where the brief does not teach the rule, or where the brief's sample breaks the rule (a small sample break stays unlinked and is listed, no departure). Output `issue57-strict-<theme>.tsv` with columns `row_no, brief_slug, entry_or_draft, first_verdict, recheck, reason, evidence`. Candidate drafts are re-checked the same way as links.

### Link outcomes

Links are `sources` strings `<Title> <URL>` appended to the entries they back, after any existing `sources`, with the title as the MCP returns it. A merge into DC-001 to DC-072 uses the same form. Symfony twins get the link where a stack-neutral brief states the shared point. No PHP-059 link is added. The PR carries a linked-entries table (entry, status, briefs, weak flags) like #376's. Weak links are flagged, not dropped.

Not linked and listed in a PR comment, with the class of each row: strict drop, first-pass drop, #356 decision 17, rewording, departure, sample break with no departure, draft contradicted by a brief.

### Candidate outcomes

New candidates go to `kanon/catalog/domain-correctness.json`, numbered DC-073 onward, each `status: candidate`, `scope: php-core`, one draft `checks` item (`tool` `review` or `grep`, `status: draft`), the brief links as `sources`, and a keyword the first pass proposes (decision 9 of #376). An idea goes into an existing section when it fits one of the eight; a fit with none needs a new section, named in the PR. Drafts follow #356 decision 15. The PR holds a candidate table (ID, section, keyword, rule, check idea, sources, open question) in comments, as #376 did.

A brief idea that matches DC-001 to DC-072 is merged: the brief goes into that entry's `sources`, the `rule` text stays, and wording the brief suggests goes to #368 as a comment. The Wallets and Cold chain themes are expected to land mostly in Money arithmetic and records, Ledgers and reconciliation, Ordering and events and Retries and keys; that is a guess before the mapping, not a result.

### Follow-up outcomes

- Repeats of open items: one comment per issue on #354, #355, #368, #377, #378 and #379 (and on #350 or #351 if a brief repeats one) with the batch 3 brief links. Only new items go to new issues.
- New rewording items: one new issue, one decision each.
- New departures: one new issue (not needed if every departure is settled by an earlier decision).
- New out-of-topic ideas that do not repeat a #355 or #379 item: one new issue that decides their families and scope.
- Repeats of a closed issue's settled item: checked against that decision and listed in the PR only.
- No yield: listed in a PR comment per brief with a reason class (project-specific business rule, process advice, UI or product requirement, other, already covered, tool choice or scope limit).

## Build

1. Append the `sources` strings to existing entries (links only: no `keyword`, `rule`, `items`, `checks` or `status` change).
2. Add the merge sources to DC entries.
3. Add DC-073 onward to `domain-correctness.json`.
4. `node kanon/scripts/catalog.mjs generate`, then `check`. With every new entry a candidate, `generate` leaves `detect.json` and every other reference unchanged and leaves `domain-correctness.md` unchanged unless a section is added.
5. Wiring: none. `FRAMEWORK_FAMILIES`, `family-routes.json`, `STACKS`, the standards-discovery lists, the SKILL.md tables and the pins in `catalog.test.mjs` and `findings.test.mjs` stay as they are (decision 1).

## Steps

1. Plan commit: `docs(factory): plan #57, link briefs 31 to 42`, on the session branch. The branch merges origin/main if main moves; it never rebases.
2. Approval record: `docs(factory): record plan approval for #57`.
3. Mapping and strict re-check (the method above), then the build commit: `feat(kanon): link briefs 31 to 42 and extend the domain-correctness family (#57)`.
4. Archive commit, last before the gates: `chore(factory): archive the #57 plan`. The PR body links the plan at the plan commit's sha.
5. Gates (below), then the PR with the label `needs-pr-read`, the PR comments, the follow-up issues and the comments on the open issues.
6. Owner candidate decisions in the PR (keep, reword or reject each candidate; nothing turns active). A decisions commit applies them: revert the archive commit, apply, archive again with the same subject.
7. Wait. After 2027-01-07, 2027-01-14 and 2027-01-21, re-read the briefs of that date through the MCP one at a time with a title check, rerun the 6-word overlap scan on the published text, relink any changed title, then rerun the gates and the clean-clone proof at the final head. Merge only on the owner's word, and not before every brief is published and re-read (after 2027-01-21).

## Verification

- `node kanon/scripts/catalog.mjs generate`, then every check in `.factory/recipe.yml` locally (the `kanon-compile-deps` setup and 23 checks), including `kanon-catalog-check`, `kanon-catalog-tests`, `kanon-pr-audit-tests`, `kanon-codebase-audit-tests`, `kanon-drift-tests`, `kanon-explain-tests`, `kanon-compile-tests`, `kanon-compile-prove` (needs the network) and `standards-discovery-tests`.
- `factory/factory-onboard/scripts/prove-recipe.py` at the final head, from a clean clone at the pushed head. Run it again after the last re-read in step 7.
- A 6-word overlap scan of every draft (catalog text, PR body, PR comments, follow-up issue texts) against every brief text (the MCP text of the three published briefs and the vault text of all 12, then the MCP text of each scheduled brief once published). Any run of 6 or more shared words is rewritten until the scan shows zero runs.
- A read-only script compares every pre-existing entry in `kanon/catalog/*.json` with origin/main and shows that only `sources` changed on them, that every new `sources` string is `<Title> <URL>` for one of the 12 briefs, that no existing DC `rule` text changed, and that every new entry is a candidate with `scope: php-core` and at least one source.
- Every linked URL equals `https://codyssey.dev/projects/<slug>`, every title matches the MCP `title`, and the status of all 12 briefs is re-read through the MCP on the day the PR opens and after each release date.
- `git diff origin/main -- kanon` shows no change to `detect.json`, no new rule line in any reference, and no change to `families.json`.
- Tier 3 (the change touches `kanon/catalog/*.json`): one independent diff review on the default model. No Kanon audit (no PHP in the repo). No diagram, event model or board: internal data change.

Estimate basis, from batches 1 and 2: a DC candidate costs about 21.5 changed lines in the JSON, and a link or merge source about 1.3 lines. Batch 2 (15 briefs) produced 29 candidates and 406 link and merge pairs. For 12 briefs, three of them beginner, expect 15 to 30 new candidates (320 to 650 lines) and 250 to 400 link and merge pairs (325 to 520 lines), plus the plan file (about 190 lines) and, per new section, about 10 lines. No test or fixture line changes unless a section is added. The decisions commit is about 4 lines per candidate that is reworded and none for a keep or reject beyond removing the entry.

## Out of scope

- Any brief after number 42.
- Acceptance-criteria extraction (the vault note keeps it beside the catalog).
- Rule wording, keyword or `items` changes to active entries, and `rule` changes to DC candidates (wording suggestions go to #368 or the rewording issue).
- Turning any candidate active, and any change to `kanon/kanon-compile/`, `kanon/scripts/` or the audit wiring (activation stays in #368).
- Lifting rules to `language-agnostic`.
- A new family, and so any change to `families.json`, the php-kanon `SKILL.md` or the pin at `catalog.test.mjs:831`.
- Copying any brief text into the repo, the PR or an issue.

## Open questions for the owner

None of the four owner decisions are open. Three points the facts above do not settle:

1. Overlap scan source for the three published briefs: the MCP text and the vault text differ by about 9 to 16 percent of 6-word runs (vault front matter, introduction and related links). The plan scans both. Confirm that the vault-only blocks count as brief text for the scan.
2. A scheduled brief's `description` and `summary` are already returned by the MCP before publication. The plan treats them like any other brief text for the scan and the mapping. Confirm, or say they may be quoted as titles are.
3. If a scheduled brief changes before it publishes, the plan re-maps only the changed parts after the release date. If a brief is moved to a later date or unpublished, say whether the PR waits for it, drops it with a listing (as #376 decision 12 does for an unpublished brief), or splits the late briefs into a follow-up.
