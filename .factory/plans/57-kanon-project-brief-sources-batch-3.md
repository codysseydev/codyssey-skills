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
- Text availability for mapping: the three published briefs are read in full through the MCP and also exist in the vault; the nine scheduled briefs exist only in the vault. The MCP and vault texts of the published briefs share about 84 to 91 percent of their 6-word runs; the rest is vault front matter, introduction and related-links blocks that the MCP does not return. The Commission tracker is mapped from its vault text (decision 6).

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

## Mapping result

Counts at the final head of the #57 branch.

- Sources: 355 appended on 85 existing entries (292 strong, 63 weak).
- Candidates: 25 new, DC-073 to DC-097 (23 SHOULD, 2 MUST: DC-078 and DC-087).
- Unlinked pairs: 42 (sample-break 12, strict drop 10, first-pass drop 9, #356 decision 17 7, departure 3, draft contradicted by a brief 1).
- No-yield ideas: 119 (project-specific business rule 47, UI or product requirement 27, tool choice or scope limit 21, process advice 15, other 8, already covered 1).
- Follow-ups: 88 rows (new out-of-topic item 15, new departure 1, #368 wording line 35, repeat on #368 1, repeat on #355 19, repeat on #379 11, repeat on #354 5, repeat on #377 1). None is posted by the PR.

#### Unlinked pairs, by brief

##### Affiliate platform (4)

| Entry | Class | Reason |
|---|---|---|
| AFF-D6 | first-pass drop | Owner dropped the draft: it describes one client's pre-funded pool and the existing atomic-claim link already covers the correctness part. |
| DC-019 | strict drop | Lock window is not a hold on limited capacity or credit; brief only touches the same clock topic. |
| DC-032 | sample-break | The brief acknowledges a refund whose order is not yet known, yet rejects one whose line does not exist inside an order it already holds; DC-032 wants an unmatched message acknowledged and recorded for an operator, not refused. Same shape as the courier receipt naming no message. |
| PHP-059 | #356 decision 17 | Owner decision 17 of #356: a lock or a conditional update fixes the same failure, so the unique-index entry is not linked. Idea: An order id is scoped to its shop, so two shops may reuse one id and a refund naming a foreign order is ignored |

##### Referral program (4)

| Entry | Class | Reason |
|---|---|---|
| DC-022 | sample-break | Rule requires refusing a reused key with different content; the brief instead treats a repeat with other lines as an ordinary repeat and ignores it. |
| DC-027 | sample-break | The brief breaks ties between same-instant events by storage (arrival) order; DC-027 says same-time events are ordered by one stated rule, not arrival order. Same shape as the receipt-order sample break already listed under DC-027. |
| DC-032 | sample-break | The brief acknowledges a refund whose order is not yet known, yet rejects one whose line does not exist inside an order it already holds; DC-032 wants an unmatched message acknowledged and recorded for an operator, not refused. Same shape as the courier receipt naming no message. |
| PHP-059 | #356 decision 17 | Owner decision 17 of #356: a lock or a conditional update fixes the same failure, so the unique-index entry is not linked. Idea: Generated codes in a large batch never collide |

##### Commission tracker (1)

| Entry | Class | Reason |
|---|---|---|
| PHP-010 | strict drop | Brief supplies its own word list; the learner is not asked to keep a project glossary. |

##### Translation marketplace (5)

| Entry | Class | Reason |
|---|---|---|
| DC-042 | sample-break | Evidence package is made immutable, but the erasure checkpoint orders evidence copies redacted in place after the dispute ends and records rewritten across the system. |
| DC-062 | strict drop | Brief enforces a conservation identity on the statement and split sums, not zero-sum booking per event with an account per kind of money. |
| PHP-059 | #356 decision 17 | Owner decision 17 of #356: a lock or a conditional update fixes the same failure, so the unique-index entry is not linked. Idea: Two registrations of one address at the same moment create one account. |
| PHP-059 | #356 decision 17 | Owner decision 17 of #356: a lock or a conditional update fixes the same failure, so the unique-index entry is not linked. Idea: A translator may bid once per job, and a duplicated submission keeps only one bid. |
| TRN-D2 | draft contradicted by a brief | The marketplace refuses a stop that was acted after approval even when it arrives inside the wait, which is the opposite of the trimmed draft; the Escrow desk is the only source. One wording line recorded. |

##### Escrow desk (1)

| Entry | Class | Reason |
|---|---|---|
| DC-036 | sample-break | The brief ignores a sent price where DC-036 wants it refused; the server-side pricing point itself is taught. |

##### Quote tool (1)

| Entry | Class | Reason |
|---|---|---|
| DC-019 | strict drop | Capacity is counted from job states; no hold with its own end instant. Owner answer also splits the pair (DC-018 linked, DC-019 dropped). |

##### Telemetry platform (5)

| Entry | Class | Reason |
|---|---|---|
| CCH-D6 | first-pass drop | Owner moved the gap-is-unknown idea to #379 OT-35 as an extra source instead of a candidate; the fridge log takes the opposite gap rule. |
| CCH-D9 | first-pass drop | Owner dropped the draft as a style heuristic about how to round an average; only the cold-chain theme states it. |
| DC-023 | sample-break | Not linked: DC-023 says settle an unknown outcome by asking or repeating the same request, never a new one; the brief accepts duplicates over loss on purpose. |
| DC-067 | strict drop | A superseded statement lists kinds of changed input, but no per-record before and after list for a person to act on. |
| PHP-059 | #356 decision 17 | Owner decision 17 of #356: a lock or a conditional update fixes the same failure, so the unique-index entry is not linked. Idea: Registering an id that exists is refused with the first record untouched. |

##### Cold room monitor (9)

| Entry | Class | Reason |
|---|---|---|
| CCH-D6 | first-pass drop | Owner moved the gap-is-unknown idea to #379 OT-35 as an extra source instead of a candidate; the fridge log takes the opposite gap rule. |
| CCH-D9 | first-pass drop | Owner dropped the draft as a style heuristic about how to round an average; only the cold-chain theme states it. |
| DC-009 | strict drop | The brief converts instants to local dates only; it never turns a local wall time into an instant. |
| DC-032 | sample-break | Not linked: DC-032 says record such a message for an operator and acknowledge it, not refuse it. |
| DC-042 | sample-break | Assignment history may be changed in place by back-dating start or end with no earlier version kept, which breaks no-in-place-edit for a history record. |
| DC-054 | sample-break | Refuses a receipt that names an unknown page, the opposite of holding an early message until its record exists. |
| DC-068 | strict drop | Lot records use placements for temperature history; tracing a lot to the people who received it is never taught. |
| PHP-059 | #356 decision 17 | Owner decision 17 of #356: a lock or a conditional update fixes the same failure, so the unique-index entry is not linked. Idea: A second registration of an existing serial is refused with no duplicate. |
| REL-001 | first-pass drop | Owner answer: a live device upload is not a batch import, so REL-001 does not reach it; no departure logged. |

##### Fridge log (2)

| Entry | Class | Reason |
|---|---|---|
| DC-027 | first-pass drop | Owner answer: the fridge log refuses a future time rather than capping it, so a link would mislead; the strict re-check also drops it because the brief refuses late and out-of-order readings. |
| DC-029 | first-pass drop | Owner answer: the fridge log stores only the measured time, so a link would mislead a reader of DC-029. |

##### Remittance wallet (4)

| Entry | Class | Reason |
|---|---|---|
| DC-007 | sample-break | Brief cuts the sending-limit month on the UTC calendar month and the statement range by UTC date, which is what the rule forbids |
| DC-019 | sample-break | Held-for-review and confirmed-hit money stays set aside beyond its 15 minutes until a person decides, with no end instant and only an overdue flag, which breaks the rule's system-release clause |
| PHP-059 | #356 decision 17 | Owner decision 17 of #356: a lock or a conditional update fixes the same failure, so the unique-index entry is not linked. Idea: Parallel sign-ups with one email yield one customer. |
| REL-001 | departure | Whole-file refusal against REL-001's continue-with-the-rest import. |

##### Tuition wallet (4)

| Entry | Class | Reason |
|---|---|---|
| AUTH-008 | first-pass drop | Owner answer: the tuition brief wants distinguishable refusal reasons for a foreign quote or payee; it is linked to AUTH-002 only (weak) and no departure is logged. |
| DC-019 | strict drop | Quote expiry is a price window, not a hold on capacity or credit (a quote is issued even for an empty wallet); money set aside by a confirm has no end instant here |
| MD-007 | departure | Same shape as the Food platform case settled in #376 decision 30 (#204 item 13): two records, one transaction, against MD-007's one aggregate per transaction. |
| REL-001 | departure | REL-001 says one bad row should not discard the good ones; a statement file is whole or nothing. |

##### Cash tracker (2)

| Entry | Class | Reason |
|---|---|---|
| DC-013 | strict drop | Overspend refusal is taught, but the brief explicitly leaves two simultaneous spenders out of scope for the next project; no atomic claim is taught |
| MD-041 | strict drop | Lines are kept per currency and unknown codes refused, but the brief never says a stored amount must travel with its currency code or forbids a bare number; topic only |

#### Full list of no-yield ideas (119)

##### Affiliate platform (20)

| Idea | Reason |
|---|---|
| Four worked scenarios decide who absorbs a late refund, with money already paid never clawed back from the payee | project-specific business rule |
| Suspension of a payee halts new earnings only; a separate hold mechanism is what freezes existing money | project-specific business rule |
| One command starts the product; README takes a reviewer from clone to a paid commission in 20 minutes and lists each test command | process advice |
| A program needs a name and a valid landing URL, several programs per merchant | UI or product requirement |
| New rate for a category needs at least 7 days of notice, first rate any time after publishing, range 1 to 12 percent | project-specific business rule |
| Approval records the disclosure acknowledgement and the affiliate's own customer keys, visible to that merchant and an operator | UI or product requirement |
| Links of a suspended affiliate or closed program are shown dead on purpose | UI or product requirement |
| Affiliate records bank details, country, tax status; threshold may be raised, never lowered below 2,000 cents; no tax is computed | project-specific business rule |
| Every visitor, including on dead or unknown links, is forwarded to the shop; clicks on dead links never earn | UI or product requirement |
| Crawler clicks are not counted; operator lists discarded clicks by reason with counts | UI or product requirement |
| Most recent eligible click takes the credit; when the guard is on, clicks under 5 s before the order are skipped | project-specific business rule |
| Coupon-code leakage is documented as a known gap that is left unsolved | tool choice or scope limit |
| A refund against an order with no credited affiliate, or against a zero commission, is accepted without error and has no effect | project-specific business rule |
| A refund reported after payment, or dated on or past the lock, becomes the merchant's loss; the affiliate is never debited | project-specific business rule |
| Hold when an order carries a customer key registered as the affiliate's own, or after more than 20 clicks in a minute from one visitor | project-specific business rule |
| Payouts twice monthly above a 2,000 cent minimum, summed across merchants | project-specific business rule |
| A payout rejected afterwards by the bank puts the money back in the balance, payable on the following payout day | project-specific business rule |
| Dashboards flag a silent merchant, one passing no visitor token, one reporting every order 3 days late | UI or product requirement |
| Operator timeline for one order from first click to payout in order, naming any part that could not be loaded | UI or product requirement |
| Committed results file per seed with pass and fail per condition | process advice |

##### Referral program (10)

| Idea | Reason |
|---|---|
| Allocation of loss for a refund that occurred inside the commission's pending period but reached the shop after it, versus one that occurred after | project-specific business rule |
| Messages signed, retries re-signed one second later with the same body bytes (worked example) | process advice |
| Time-setting and time-moving commands refuse to run under the production configuration | other |
| Terms need 168 hours of notice and an effective date later than the newest version; only the first version may start at once | project-specific business rule |
| Staff-side operations authenticated by one shared staff secret | tool choice or scope limit |
| Application validation (email format, channel URL scheme, two-letter country, duplicate email) | UI or product requirement |
| An erased creator is not paid and the payout run skips her | project-specific business rule |
| Results committed to the repository | process advice |
| A refund once payment has gone out falls on the shop, and settled payouts are never reversed | project-specific business rule |
| Windows and the 35-day lock are counted as multiples of 24 hours, not calendar days | other |

##### Commission tracker (2)

| Idea | Reason |
|---|---|
| Friend needs a non-empty name and code; order total above zero; delivery date not before order date; unknown code refuses the order | UI or product requirement |
| One user, no sign-in, run only on the owner's computer | tool choice or scope limit |

##### Translation marketplace (15)

| Idea | Reason |
|---|---|
| The person's acted time decides between competing actions, so an earlier action entered later still wins and a later-acted dispute is refused even inside the wait. | other |
| An unverified account cannot post, propose, accept or pay. | UI or product requirement |
| The translator sees her onboarding state and the outstanding items, and hiring does not wait for verification. | UI or product requirement |
| Only staff can suspend or reinstate, and the account records who, when and why. | UI or product requirement |
| Language codes come from a fixed list and a job needs a whole word count and a future deadline. | UI or product requirement |
| Search lists only open jobs and live profiles and shows what was just posted. | UI or product requirement |
| Losing bids are marked as unsuccessful and both sides can view the new contract. | UI or product requirement |
| File size limit, review window restarts on revision, cancellation only before delivery. | project-specific business rule |
| Inbox, push and digest follow the recipient's chosen channels, and messages carrying contact details are flagged. | project-specific business rule |
| Thread display follows send order. | UI or product requirement |
| The hold clock stops while frozen, and a waiting payout restarts its wait on reinstatement. | project-specific business rule |
| Each side's review stays private until both exist or the deadline passes, then they go public together. | project-specific business rule |
| Support gets a single time-ordered view of a contract, and a section whose service is down shows as unavailable while other sections still load. | UI or product requirement |
| Real escrow licensing, a stand-in processor, a single currency and no fraud scoring are all excluded. | tool choice or scope limit |
| A written walkthrough of a milestone's life and the plain-language timer rules, with the client's volume figures. | process advice |

##### Escrow desk (5)

| Idea | Reason |
|---|---|
| A declined card shows its reason, leaves the milestone waiting and allows another try. | UI or product requirement |
| Provider messages are unsigned in the stand-in and the desk is assumed to sit on a closed network. | tool choice or scope limit |
| The caller names the acting user in each call, with no sign-in, since the desk must stay off the public internet. | tool choice or scope limit |
| Chargebacks, bank failures after acceptance, currency conversion, tax, mediation steps and web front end are left out. | tool choice or scope limit |
| A translator may register without a payout destination but a proposal from one is rejected. | project-specific business rule |

##### Quote tool (8)

| Idea | Reason |
|---|---|
| A request that fails validation stores nothing, so the job count is unchanged afterwards. | already covered |
| Working days only, weekend deadlines share the preceding Friday's room, counting starts tomorrow, overdue accepted jobs are left out of the check. | project-specific business rule |
| A refusal names the failing deadline, the load against capacity there and the earliest deadline that would fit. | UI or product requirement |
| A job's detail view lists its past states with timestamps. | UI or product requirement |
| The pricing formula itself (per-word rate with a floor). | project-specific business rule |
| Reading a job with an unknown identifier gives a clear refusal. | UI or product requirement |
| No login and the tool must not be exposed to the internet, because it has a single user. | tool choice or scope limit |
| Concurrent edits of one job and duplicate or late requests are out of scope for one user on one tool. | tool choice or scope limit |

##### Telemetry platform (12)

| Idea | Reason |
|---|---|
| A trip's record starts when the trailer is loaded, so a night at the depot belongs to it. | project-specific business rule |
| The simulator keeps failed uploads and retries them rather than dropping them. | tool choice or scope limit |
| A logger has exactly three probes in fixed slots and positions. | project-specific business rule |
| A probe without any record counts as calibrated. | project-specific business rule |
| A trip needs vehicle, shipper, receiver, driver, range and probe layout, with refusals for bad limits. | project-specific business rule |
| The receiver's own core reading is kept apart from logger data and never enters summaries. | project-specific business rule |
| Work after a late batch scales with what changed, not with the day. | other |
| Two consecutive bad readings open an excursion, a five-minute hold closes it, and a lone reading or a probe outside the layout opens nothing. | project-specific business rule |
| An excursion discovered once over earns the quality manager a medium alert, chosen by its status at the newest reading. | project-specific business rule |
| Every view shows an as-of time within six minutes of the newest reading. | UI or product requirement |
| A rejection is tied to its trip and carries no money. | project-specific business rule |
| Hardware, door sensors, GPS, billing, container orchestration and regulation claims are left out. | tool choice or scope limit |

##### Cold room monitor (8)

| Idea | Reason |
|---|---|
| A fresh clone must run with one command in ten minutes and the README lists the test commands. | process advice |
| The document must state its own release rule for a lot because the client gave none, and list what the data cannot answer. | process advice |
| One shared admin secret gates all manager actions, so the product must not face the internet. | tool choice or scope limit |
| A view lists silent periods with noticed, ended and reason, and a restart keeps one period. | UI or product requirement |
| One batch of 100 readings may touch at most 8 buckets. | other |
| Two consecutive bad readings open an excursion, five minutes back in range close it, and the end is the last bad reading. | project-specific business rule |
| An excursion first seen after it ended or a silent logger yields a low alert for the manager only; a merge closes the absorbed alert. | project-specific business rule |
| Shared admin secret, no staff login, simulated hardware and SMS, no regulation claim. | tool choice or scope limit |

##### Fridge log (11)

| Idea | Reason |
|---|---|
| A refused input gives a readable reason and leaves the stored list untouched. | other |
| Registration rejects a lower limit above the upper limit, a negative allowance and non-numeric values. | project-specific business rule |
| Both range ends are inclusive; a freezer has an upper limit only. | project-specific business rule |
| Many warm readings in a row make one excursion, and its length is minutes of clock time, not a reading count. | project-specific business rule |
| Each stretch between two readings takes the earlier reading's status, so a long silence after a warm value is billed as warm time. | project-specific business rule |
| An excursion crossing midnight appears on one sheet only, that of its first day. | project-specific business rule |
| Readings stamped at or before the last accepted one for a unit are turned away, on purpose, with late and repeated readings left to the monitor project. | tool choice or scope limit |
| The chosen interface (page, API or command line) is justified in a sentence or two. | tool choice or scope limit |
| Each unit displays one of four states. | UI or product requirement |
| No alerts, logins, signing, sensors, silence detection or charts, and the program stays off the internet. | tool choice or scope limit |
| The README gets a reviewer to the day sheets within ten minutes and data survives a restart. | process advice |

##### Remittance wallet (14)

| Idea | Reason |
|---|---|
| A glossary and the ledger postings of a sample transfer, plus the night of the double payment replayed minute by minute. | process advice |
| A dozen or more rules, each checkable by looking at the product and none using vague words like 'usually'. | process advice |
| A documented command advances the product's clock by hours, days or years. | other |
| The fee is shown beside the converted amount and not folded into it. | UI or product requirement |
| A catalogue of each possible bank reply or failure, with the sender's view and the books' view, and one fixed layout for the statement file. | process advice |
| Per-transfer maximum, tier limits and which transfers count towards the month. | project-specific business rule |
| The sender recovers source plus fee at the original rate, the fee returns on every failure, and the company position carries the difference. | project-specific business rule |
| A sent payout can be asked back; the books change only if the bank takes it back, and a refused recall changes nothing. | project-specific business rule |
| The client's thresholds for amount, frequency, structuring and sanctions, with edge cases and a name-similarity rule with near-miss pairs. | project-specific business rule |
| A transfer on hold is not a failure, the sender is not informed which rule fired, and a confirmed hit triggers no message to the sender. | project-specific business rule |
| A freeze refuses new transfers, pauses confirmed ones, stops queued payouts, resumes each once on lift, and tells the sender without a reason. | project-specific business rule |
| Working days run Monday to Friday except bank-declared closures, and breaks fall due after one working day. | project-specific business rule |
| A daily per-currency position with a cover alert when below a day of payouts. | project-specific business rule |
| Card funding, real bank formats, apps, cash pickup, document review, filings, tax, hedging and cloud deployment. | tool choice or scope limit |

##### Tuition wallet (8)

| Idea | Reason |
|---|---|
| The learner writes ten or more must-hold rules, each with the failure it guards against, plus six flows. | process advice |
| Rate movement is the agency's loss, the fee is refunded whole, and a payout still unanswered returns nothing. | project-specific business rule |
| The policy is decided before building and every table cell has a test that asserts it. | process advice |
| Closing needs a zero balance and no unfinished transfer, and a closed customer can add no payee and confirm nothing. | project-specific business rule |
| The control that advances the clock for the whole product. | other |
| The provider's message signatures are not checked in this brief. | tool choice or scope limit |
| A 12,000.00 EUR payment cap, a flat 300-cent fee, a one-minute quote and a seven-year record rule. | project-specific business rule |
| Tiers, sanctions, payout recall, route pausing, apps, tax and cloud deployment are left out. | tool choice or scope limit |

##### Cash tracker (6)

| Idea | Reason |
|---|---|
| The example month is replayed through the tracker and compared line by line against the hand count, and a mismatch is investigated and not silenced. | process advice |
| A short document states the owner's currencies, rate meaning, zone and rounding before anything is built. | process advice |
| Entries persist across closing and reopening the program. | UI or product requirement |
| History rows display the counterpart currency, the typed rate and the other leg; a monthly view sums inflow and outflow per currency. | UI or product requirement |
| One user, no login, no live rates, no fees, no payouts, no yen, no charts or tax; not for the internet. | tool choice or scope limit |
| Two people spending the same pile together is left for the next brief up. | tool choice or scope limit |

The plan was carried out with the deviations listed in the PR body.

## Out of scope

- Any brief after number 42.
- Acceptance-criteria extraction (the vault note keeps it beside the catalog).
- Rule wording, keyword or `items` changes to active entries, and `rule` changes to DC candidates (wording suggestions go to #368 or the rewording issue).
- Turning any candidate active, and any change to `kanon/kanon-compile/`, `kanon/scripts/` or the audit wiring (activation stays in #368).
- Lifting rules to `language-agnostic`.
- A new family, and so any change to `families.json`, the php-kanon `SKILL.md` or the pin at `catalog.test.mjs:831`.
- Copying any brief text into the repo, the PR or an issue.

## Owner decisions at plan approval (2026-12-18)

5. The plan is approved as drafted.
6. The private copy of the Commission tracker brief used for mapping and the overlap scan is the vault text, because the MCP copy was retyped and not exact. The MCP is re-read on the day the PR opens for status and title.
7. Overlap scan scope: every brief text counts, including the vault front matter, introduction and related-links blocks of the published briefs and the MCP summary and description of the scheduled briefs.
8. If a scheduled brief moves to a later date or is unpublished before 2027-01-21, the run brings the facts to the owner; there is no standing rule.
