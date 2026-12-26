// Pick-up script for the factory's scheduled task: claim one eligible `factory` issue,
// release it afterwards, or list what would be picked up.
//
// Usage:
//   node pick-up.mjs list    --repo <owner/name> [--repo ...]
//   node pick-up.mjs claim   --repo <owner/name> [--repo ...] --run-id <id> [--only <owner/name#n> | --issue <n>] [--dry-run]
//     (--issue <n> with one --repo is the hand-started form used by the /factory-run skill; it behaves like --only)
//   node pick-up.mjs release --repo <owner/name> --issue <n> --run-id <id>
//   node pick-up.mjs busy    --repo <owner/name> [--repo ...]
//   node pick-up.mjs sweep   [--repo <owner/name> ...] [--dry-run]
//   node pick-up.mjs family  --repo <owner/name> --issue <n>
//   node pick-up.mjs builds-on --repo <owner/name> --issue <n>
//   node pick-up.mjs lint    --repo <owner/name> [--repo ...]
//   node pick-up.mjs age     --repo <owner/name> --issue <n> --run-id <id>
//
// claim and list order candidates by stage (archive, implement, plan), then effective priority
// (priority:high, none, priority:low; a Depends on: blocker inherits from the open issues waiting on
// it), then issue number, then --repo order.
//
// sweep runs the stale sweep (the one claim runs) with no `armed` check and no claim: {status: 'swept',
// dry_run, repos, stale[, warnings]}. Without --repo it uses every lane repo (lane-table.mjs plus
// projects-lane.json). busy and list also print `stale` (always present): the stale locks of their
// repos, read-only. Only claim and sweep clear them.
//
// age reads only the run's own claim.json (no gh call, no dashboard call, no transcripts) and changes
// nothing. It prints {status: 'held', lock, run_id, claimed_at, age_minutes, limit_minutes: 210,
// stale_minutes: 240, over} when the lock's run id is --run-id (`over`: claimed_at is 3.5 hours or
// more from now, in either direction, as the sweep reads it), {status: 'other_run', lock, run_id,
// claimed_at} for another run's lock, {status: 'not_claimed', lock} when there is no lock folder, and
// {status: 'unreadable', lock, reason} when claim.json is missing or broken. Exit 0 for all four. An
// unattended run calls it before each long step so it can stop itself at 3.5 hours, before the 4-hour
// sweep marks it failed (#449).
//
// claim returns the issue's `attempt`: 1 plus the number of times factory-failed was added to it.
//
// Lock states (classifyLock): `running` (a live run), `paused` (the run stopped at the Claude usage
// limit and the reset is not reached), `resumable` (stopped at the limit, now >= reset + 1 minute),
// `stale`. A stopped run is found by reading session transcripts (usage-limit.mjs). A lock that
// stopped at the limit is stale only 4 hours after its reset; any other lock is stale once
// claimed_at is more than 4 hours from now, in either direction. `busy` prints {busy: true, lock,
// claimed_at, state, paused_until?} for the first lock of the given repos that is running or
// paused, else {busy: false}. busy also sends a `paused` event (with paused_until, the limit reset)
// to the dashboard for every paused lock of its repos, on every call. claim adopts one resumable
// lock of its --repo repos (or of --only) instead of claiming a new
// issue: same issue, action and attempt, new run id, `resumed: true`, and a `released` event for the
// old run and a `claimed` one for the new (it carries `resumed_from`, the old run id).
// Before it adopts, claim reads the issue. A resumable lock whose issue is gone, lost the factory
// label, or is closed for a non-archive action is released instead (comment, `released` event) and
// listed under `dropped` ([{repo, issue, run_id, reason}], present on any claim result when
// non-empty); claim then goes on to the next resumable lock or a normal claim. A claim made with
// --only (hand-started, an interactive session) writes `hand_started: true` into claim.json, also when
// it adopts a lock. Such a lock is never paused or resumable: classifyLock skips its transcript, so it is
// running until the 4 hour rule makes it stale, and no tick or --only claim adopts it.
//
// State lives in $FACTORY_HOME (default ~/.factory): `armed` (arm file),
// `locks/<owner>-<repo>-<issue>/claim.json` (it holds the attempt), and
// `expired/<lock>.<takenAtMs>.<uuid>`, where the stale sweep moves a lock before it handles it.
// The sweep also finishes folders a killed sweep left there. One JSON object on stdout, errors on
// stderr.
// Exit 0 for every normal outcome, 1 on an unexpected error (lint also exits 1 when it prints a
// problem, and release exits 1 with status `stop_comment_missing` and keeps the lock when a stop
// label was added after the claim and no later comment contains the run id), 2 on bad usage.
//
// lint reads the open `factory` issues of its --repo repos and prints a JSON array of broken link
// lines, [] when there are none: `unparseable` (bad tokens on a Parent:, Children: or Depends on:
// line), `missing-from-parent` (the parent's Children: line does not list the issue),
// `parent-mismatch` (a listed child's Parent: line names another issue or none) and `unreadable`
// (a parent or listed child that could not be read). Closed relatives are read like open ones.
//
// claim, release, busy and the stale sweep (claim, sweep) also POST run events (claimed, released, expired, paused)
// to the dashboard's /api/runs. FACTORY_DASHBOARD_URL overrides https://factory.codyssey.dev;
// FACTORY_INGEST_TOKEN overrides the Keychain item `codyssey-factory-ingest`. A dashboard failure
// never changes the command result: it shows up as the `dashboard` field and one stderr line. busy
// has no `dashboard` field, so for busy a failure shows only as the stderr line.
// FACTORY_CLAUDE_PROJECTS overrides the transcript folder ~/.claude/projects.
//
// needs-pr-read is a skip label, except on a CLOSED issue that a merged PR closed: the owner merged
// the PR, so the issue falls through to the archive logic (the archive run removes the label).
//
// A CLOSED plan-approved issue gets `archive` only when a PR that closed it merged. A closed issue
// with no closing PR, or none merged (the owner closed it at a stop), is not eligible
// (`closed with no merged closing PR`); a failed closing-PR read is not eligible either
// (`closing PRs unreadable`, the next tick reads again). A closed parent (a `Children:` line) is
// exempt: no PR closes a parent, so it keeps the Children: rule below.
//
// Dead dependencies: gh.issueState gives CLOSED_UNMERGED for a PR closed without merging,
// CLOSED_NOT_PLANNED and CLOSED_DUPLICATE for an issue closed with state_reason not_planned or duplicate;
// any other closed issue is CLOSED, and a PR merged is MERGED. Those three are dead: they did not deliver
// the work the issue waits for (DEAD_DEP_WORDS names them). evaluateIssue reads every `Depends on:` ref, so an
// open one does not hide a dead one. A dead ref blocks the issue, and the reason names every dead ref
// (`dependency o/r#2 is a PR closed without merging`, joined with "; "), until the owner answered.
// The notice: claim (a lane claim only; list, --dry-run and --only send and write nothing) comments
// `Blocked on <ref>[, <ref>...].` (first line, refs as owner/name#n), POSTs a stage event (stage waiting,
// waiting_reason question, three options) to <dashboard>/api/stage-events with the /api/runs bearer
// token, timeout and retry policy, and only then adds needs-decision. The dashboard's inbox and Slack
// alert come from that event; the comment alone does not reach the owner.
// readDeadDepNotice reads the state from the issue timeline and counts only comments of an OWNER, MEMBER
// or COLLABORATOR. A notice is a comment with that `Blocked on` first line. Per dead ref: `answered` when a
// notice naming it is followed by needs-decision added and then removed (the dashboard's Answer button
// does that and never edits the `Depends on:` line), `asked` when a notice names it but that cycle did not
// happen, else `none`. A comment after the answer that starts `Parked on <that ref>.` or `Dropped:` shows
// that a run acted on the answer and uses it up: the ref is `none` again until a new notice. All answered
// -> the dead refs no longer block; any `none` -> claim comments, sends and labels; else `asked` -> claim
// sends the event and labels again with no second comment (the event or label failed last tick).
// An unreadable timeline blocks the issue with no message; the next tick reads again. A failure for one
// issue never stops the others or the claim. Every such issue goes in claim's `skipped` array
// ({repo, issue, reason}): `asked the owner: <reason>` or `could not ask the owner (<error>): <reason>`.
// `skipped` is on any result of a lane claim when it is not empty.
//
// Child issues: an issue body may carry `Parent: owner/name#n` (a child) and `Children: #a, #b` (a
// parent whose plan was split). An unparseable or multi-ref `Parent:` line makes an issue not
// eligible, open or closed. A plan-approved issue with a `Children:` line is never implemented: while
// any child is open it waits (`open child <repo>#<n>`), once every child is closed (any non-OPEN
// state) the action is `archive`; an empty, unparseable or unreadable `Children:` line is not
// eligible. A plan-approved issue without the line still gets `implement` (the run that files the
// children, or a normal issue). claim's `claimed` output carries `parent` (`owner/name#n` or null) and
// `children` (array of `owner/name#n`); a resumed claim whose issue read failed omits both.
//
// Builds on an open PR: an open issue body may carry `Builds on: owner/name#n`, one ref in another
// repo (a ref in the issue's own repo is unparseable). It is opt-in and separate from `Depends on:`,
// which keeps meaning "merged first". The ref is an open PR, or an issue with exactly one open PR that
// closes it. That PR's head must be in the ref's own repo and its author an OWNER, MEMBER or
// COLLABORATOR, else the issue waits (`builds on <ref>: <why>`). A merged PR or a closed issue counts
// as done. Only the open plan and implement path reads it, after the `Depends on:` loop; an issue with
// a `Children:` line and the archive paths skip it (a split issue's children carry their own line).
// For an issue ref only an open PR whose base repo is the ref's repo counts. `builds_on` has one shape
// per state:
//   null                                        no `Builds on:` line, or the action does not read it
//                                               (archive, an issue with a `Children:` line)
//   {ref, open: false}                          the ref is merged or closed; serve origin/main
//   {ref, open: true, pr, head_ref, head_sha}   branch mode; serve the PR head
//   {ref, blocked: <reason>}                    the line is present but does not qualify now, also
//                                               when unreadable; for an unparseable line
//                                               `{ref: null, blocked: 'unparseable Builds on: ...'}`
//   absent                                      a resumed claim whose issue read failed, as `parent`
//                                               and `children` are absent then
// claim and list output the first three. On a normal or --only claim and in list a blocked verdict
// makes the issue not eligible. A resumed claim reads the ref again and may carry the blocked shape,
// because the run already holds the issue; a run that gets `blocked` stops with a question and never
// falls back to origin/main. `builds-on` prints {repo, issue, builds_on} for one issue, as a claim
// would give it, and writes nothing (no label, comment, lock or dashboard post).
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLanes, readProjectsConfig } from './lane-table.mjs';
import { findLimitStop } from './usage-limit.mjs';

export const SKIP_LABELS = [
  'factory-failed',
  'factory-running',
  'needs-plan-approval',
  'needs-decision',
  'needs-pr-read',
];
export const TRUSTED_ASSOCIATIONS = ['OWNER', 'MEMBER', 'COLLABORATOR'];
const DONE_DEP_STATES = new Set(['CLOSED', 'MERGED']);
// A dependency that closed without delivering the work, and how the owner's question names it.
export const DEAD_DEP_WORDS = {
  CLOSED_UNMERGED: 'a PR closed without merging',
  CLOSED_NOT_PLANNED: 'an issue closed as not planned',
  CLOSED_DUPLICATE: 'an issue closed as a duplicate',
};
export const STALE_MS = 4 * 60 * 60 * 1000;
export const OWN_LIMIT_MS = 3.5 * 60 * 60 * 1000;
export const RESUME_AFTER_MS = 60 * 1000;
export const DEFAULT_DASHBOARD_URL = 'https://factory.codyssey.dev';
export const KEYCHAIN_SERVICE = 'codyssey-factory-ingest';
const POST_TIMEOUT_MS = 10_000;
const RETRY_WAITS_MS = [500, 1000]; // 3 attempts in all, same policy as the report_stage MCP tool
const RUNNING = 'factory-running';
const FAILED = 'factory-failed';
const RUN_NOW = 'run-now';
export const FACTORY_LABELS = [
  { name: 'factory', color: '47cbb0', description: '' },
  { name: RUNNING, color: 'FBCA04', description: 'A factory run holds this issue' },
  { name: FAILED, color: 'b60205', description: 'Factory: run gave up; see the last comment' },
  { name: 'needs-plan-approval', color: 'fbca04', description: 'Factory: plan posted on the issue, waiting for the owner' },
  { name: 'plan-approved', color: '0e8a16', description: 'Factory: owner approved the plan; the build may start' },
  { name: 'needs-decision', color: 'd93f0b', description: 'Factory: blocked on a question for the owner' },
  { name: 'needs-pr-read', color: 'FBCA04', description: "Factory: the PR waits for the owner's diff read" },
  { name: 'post-merge-check', color: '5319e7', description: 'Factory: a post-merge check found new Sentry issues; the archive run reads the answer' },
  { name: 'priority:high', color: 'd73a4a', description: 'Factory: pick up before normal issues' },
  { name: 'priority:low', color: 'c5def5', description: 'Factory: pick up after normal issues' },
  { name: RUN_NOW, color: '1d76db', description: 'Factory: owner asked to start a run on this issue now' },
];

export class UsageError extends Error {}

// ---------- pure logic ----------

// `Depends on:` line -> {refs: [{repo, number}], invalid: [token]}. `none` or empty -> no refs.
export function parseDependsOn(body, repo) {
  const m = /^[ \t]*Depends on:(.*)$/im.exec(body ?? '');
  if (!m) return { refs: [], invalid: [] };
  const refs = [];
  const invalid = [];
  for (const raw of m[1].split(/[,\s]+/)) {
    const tok = raw.trim();
    if (!tok || tok.toLowerCase() === 'none') continue;
    const x = /^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/.exec(tok);
    if (x) refs.push({ repo: x[1] ?? repo, number: Number(x[2]) });
    else invalid.push(tok);
  }
  return { refs, invalid };
}

// `Children:` line -> {present, refs: [{repo, number}], invalid: [token]}. Same token rules as
// `Depends on:`; `present` is true when the line exists at all (`Children: none` is present, no refs).
export function parseChildren(body, repo) {
  const m = /^[ \t]*Children:(.*)$/im.exec(body ?? '');
  if (!m) return { present: false, refs: [], invalid: [] };
  const refs = [];
  const invalid = [];
  for (const raw of m[1].split(/[,\s]+/)) {
    const tok = raw.trim();
    if (!tok || tok.toLowerCase() === 'none') continue;
    const x = /^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/.exec(tok);
    if (x) refs.push({ repo: x[1] ?? repo, number: Number(x[2]) });
    else invalid.push(tok);
  }
  return { present: true, refs, invalid };
}

// `Parent:` line -> {ref: {repo, number} | null, invalid: [token]}. No line or `none` -> ref null.
// More than one ref token on the line is invalid: the extra tokens go to `invalid`.
export function parseParent(body, repo) {
  return parseOneRef(body, repo, 'Parent');
}

// `Builds on:` line, same shape and token rules as `Parent:`. A ref in `repo` itself (a bare `#n`
// too, compared case-insensitively) is invalid: the factory does not stack PRs in one repo.
export function parseBuildsOn(body, repo) {
  return parseOneRef(body, repo, 'Builds on', true);
}

function parseOneRef(body, repo, key, otherRepoOnly = false) {
  const m = new RegExp(`^[ \\t]*${key}:(.*)$`, 'im').exec(body ?? '');
  if (!m) return { ref: null, invalid: [] };
  let ref = null;
  const invalid = [];
  for (const raw of m[1].split(/[,\s]+/)) {
    const tok = raw.trim();
    if (!tok || tok.toLowerCase() === 'none') continue;
    const x = /^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/.exec(tok);
    const own = x && (x[1] ?? repo).toLowerCase() === repo.toLowerCase();
    if (x && !ref && !(otherRepoOnly && own)) ref = { repo: x[1] ?? repo, number: Number(x[2]) };
    else invalid.push(tok);
  }
  return { ref, invalid };
}

// A ref as `owner/name#n`, the form `priority_from` uses.
export const refName = (ref) => `${ref.repo}#${ref.number}`;

// Facts from gh.buildsOn -> {status: 'done'} | {status: 'open', pr, head_ref, head_sha} |
// {status: 'blocked', reason}. Missing or malformed facts are unreadable.
export function buildsOnVerdict(ref, facts) {
  const name = refName(ref);
  const blocked = (why) => ({ status: 'blocked', reason: `builds on ${name}: ${why}` });
  const candidate = (number, c) => {
    if (!c.head_repo || c.head_repo.toLowerCase() !== ref.repo.toLowerCase()) return blocked('head is a fork');
    if (!TRUSTED_ASSOCIATIONS.includes(c.author_association)) {
      return blocked(`untrusted author ${c.author_association ?? 'unknown'}`);
    }
    return { status: 'open', pr: `${ref.repo}#${number}`, head_ref: c.head_ref, head_sha: c.head_sha };
  };
  if (facts?.kind === 'pr') {
    if (facts.merged || facts.state === 'MERGED') return { status: 'done' };
    if (facts.state === 'CLOSED') return blocked('is a PR closed without merging');
    if (facts.state === 'OPEN') return candidate(ref.number, facts);
  } else if (facts?.kind === 'issue') {
    if (facts.state === 'CLOSED') return { status: 'done' };
    if (facts.state === 'OPEN') {
      const prs = facts.open_prs ?? [];
      if (!prs.length) return blocked('no open PR');
      if (prs.length > 1) return blocked('several open PRs');
      return candidate(prs[0].number, prs[0]);
    }
  }
  return blocked('unreadable');
}

export function lockName(repo, issue) {
  return `${repo.replace('/', '-')}-${issue}`;
}

// Lock folder name -> {repo, issue} when exactly one repo's lockName prefix fits, else undefined.
// Names cannot be split back on their own, because owner and repo names contain hyphens.
export function matchLockName(name, repos) {
  const hits = [];
  for (const repo of new Set(repos)) {
    const prefix = `${repo.replace('/', '-')}-`;
    const rest = name.slice(prefix.length);
    if (name.startsWith(prefix) && /^\d+$/.test(rest)) hits.push({ repo, issue: Number(rest) });
  }
  return hits.length === 1 ? hits[0] : undefined;
}

// More than 4 hours from now, in either direction. Exactly 4 hours either way is not stale. A
// time in the future comes from a clock stepped back or a skewed file system.
export function isStale(claimedAt, nowMs) {
  const t = Date.parse(claimedAt);
  if (Number.isNaN(t)) return false;
  return Math.abs(nowMs - t) > STALE_MS;
}

export function labelNames(issue) {
  return (issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
}

const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };
const STAGE_RANK = { archive: 0, implement: 1, plan: 2 };

// An issue's own priority: 'high' (also when both labels are set), 'low', or 'normal'.
export function ownPriority(issue) {
  const labels = labelNames(issue);
  if (labels.includes('priority:high')) return 'high';
  return labels.includes('priority:low') ? 'low' : 'normal';
}

const rowKey = (repo, number) => `${repo.toLowerCase()}#${number}`;

// rows: [{repo, order, issue}]. Returns each row with `priority`, `effective_priority` and, when
// inherited, `priority_from` (owner/repo#n of the issue the effective priority came from: the label
// holder for a labelled chain). Effective priority is the highest of an issue's own and that of
// every open gathered issue whose `Depends on:` names it, through chains. Levels only go up, so a
// cycle ends. Ties between label holders go to the first in the sort order (issue number, then repo
// order).
export function withPriority(rows) {
  const sorted = [...rows].sort((a, b) => a.issue.number - b.issue.number || a.order - b.order);
  const index = new Map(sorted.map((r, i) => [rowKey(r.repo, r.issue.number), i]));
  const state = sorted.map((r, i) => ({ row: r, own: ownPriority(r.issue), level: ownPriority(r.issue), from: i }));
  const edges = state.flatMap((dep) =>
    String(dep.row.issue.state).toUpperCase() === 'OPEN'
      ? parseDependsOn(dep.row.issue.body, dep.row.repo).refs.flatMap((ref) => {
          const t = index.get(rowKey(ref.repo, ref.number));
          return t === undefined ? [] : [{ dep, target: state[t] }];
        })
      : []
  );
  for (let changed = true; changed; ) {
    changed = false;
    for (const { dep, target } of edges) {
      const higher = PRIORITY_RANK[dep.level] < PRIORITY_RANK[target.level];
      const inheritedTie = dep.level === target.level
        && PRIORITY_RANK[target.level] < PRIORITY_RANK[target.own]
        && dep.from < target.from;
      if (!higher && !inheritedTie) continue;
      target.level = dep.level;
      target.from = dep.from;
      changed = true;
    }
  }
  const out = new Map(state.map((s) => [s.row, s]));
  return rows.map((r) => {
    const s = out.get(r);
    const inherited = PRIORITY_RANK[s.level] < PRIORITY_RANK[s.own];
    const holder = sorted[s.from];
    return {
      ...r,
      priority: s.own,
      effective_priority: s.level,
      ...(inherited ? { priority_from: `${holder.repo}#${holder.issue.number}` } : {}),
    };
  });
}

// Pick-up order: stage (archive, implement, plan), effective priority, issue number, --repo order.
export function byPickUpOrder(a, b) {
  return STAGE_RANK[a.result.action] - STAGE_RANK[b.result.action]
    || PRIORITY_RANK[a.effective_priority] - PRIORITY_RANK[b.effective_priority]
    || a.issue.number - b.issue.number
    || a.order - b.order;
}

// Returns {eligible: true, action} or {eligible: false, reason}.
// issue: {number, title, state: 'OPEN'|'CLOSED', labels, body, author: {login}, authorAssociation}
// A missing authorAssociation fails closed.
// hasLock: boolean. depState: (ref) => 'OPEN' | 'CLOSED' | 'MERGED' | 'CLOSED_UNMERGED' |
// 'CLOSED_NOT_PLANNED' | 'CLOSED_DUPLICATE' | undefined.
// buildsOn: (ref) => buildsOnVerdict result; it is called only for an open plan or implement issue with
// a `Builds on:` line. An eligible result carries `builds_on` (see the header) for that path.
// closingPrMerged (optional): (issue) => true | false | undefined. true when a PR that closed the
// issue merged, false when none did (no closing PR, or all closed unmerged), undefined when the read
// failed. Asked only for a CLOSED plan-approved issue without a `Children:` line; absent reads as
// undefined. true gives `archive`, false `closed with no merged closing PR`, undefined `closing PRs
// unreadable`.
// closedByMergedPr (optional): (issue) => boolean, true when a PR that closed the issue merged AND no
// open old-flow archive PR (head branch factory/<n>-archive) exists. It is asked only for a CLOSED
// issue with `needs-pr-read`; true lifts that one skip label, so the issue reaches the closed-issue
// logic below. Absent or false keeps the skip.
// deadDepNotice (optional): (issue, deadRefs) => 'none' | 'asked' | 'answered' | undefined, asked only
// when a `Depends on:` ref is dead (CLOSED_UNMERGED, CLOSED_NOT_PLANNED, CLOSED_DUPLICATE; see
// DEAD_DEP_WORDS). 'answered': the dead refs no longer block. Anything else: not eligible, the reason
// names every dead ref; 'none' and 'asked' add `ask` ({refs: [{ref, words}], notice}) for claim.
export function evaluateIssue(issue, repo, { hasLock, depState, buildsOn, closingPrMerged, closedByMergedPr, deadDepNotice }) {
  const labels = labelNames(issue);
  if (!labels.includes('factory')) return { eligible: false, reason: 'missing label factory' };
  const assoc = issue.authorAssociation;
  if (!TRUSTED_ASSOCIATIONS.includes(assoc)) {
    return { eligible: false, reason: `untrusted author ${issue.author?.login ?? 'unknown'} (${assoc ?? 'unknown'})` };
  }
  for (const l of SKIP_LABELS) {
    if (!labels.includes(l)) continue;
    if (l === 'needs-pr-read' && String(issue.state).toUpperCase() === 'CLOSED' && closedByMergedPr?.(issue)) continue;
    return { eligible: false, reason: `has label ${l}` };
  }
  if (hasLock) return { eligible: false, reason: 'locked' };
  const parent = parseParent(issue.body, repo);
  if (parent.invalid.length) return { eligible: false, reason: `unparseable Parent: ${parent.invalid.join(' ')}` };
  const approved = labels.includes('plan-approved');
  const children = approved ? parseChildren(issue.body, repo) : undefined;
  const closed = String(issue.state).toUpperCase() === 'CLOSED';
  if (closed) {
    if (!approved) return { eligible: false, reason: 'closed' };
    if (children.present) return childrenVerdict(children, depState);
    const merged = closingPrMerged?.(issue);
    if (merged === true) return { eligible: true, action: 'archive' };
    if (merged === false) return { eligible: false, reason: 'closed with no merged closing PR' };
    return { eligible: false, reason: 'closing PRs unreadable' };
  }
  // An open issue that the post-merge check reopened for an owner answer. The dashboard removed
  // `needs-decision` (a skip label) once the owner answered, so the archive run reads the answer.
  if (labels.includes('plan-approved') && labels.includes('post-merge-check')) {
    return { eligible: true, action: 'archive' };
  }
  const { refs, invalid } = parseDependsOn(issue.body, repo);
  if (invalid.length) return { eligible: false, reason: `unparseable Depends on: ${invalid.join(' ')}` };
  // Every ref is read first, so an open dependency does not hide a dead one.
  const dead = [];
  let waiting; // the first open or unreadable ref
  for (const ref of refs) {
    const s = depState(ref);
    if (DONE_DEP_STATES.has(s)) continue;
    if (DEAD_DEP_WORDS[s]) dead.push({ ...ref, ref: refName(ref), words: DEAD_DEP_WORDS[s] });
    else waiting ??= { name: refName(ref), open: s === 'OPEN' };
  }
  const notice = dead.length ? deadDepNotice?.(issue, dead) : undefined;
  if (dead.length && notice !== 'answered') {
    const reason = dead.map((x) => `dependency ${x.ref} is ${x.words}`).join('; ');
    return notice === 'none' || notice === 'asked'
      ? { eligible: false, reason, ask: { refs: dead.map(({ ref, words }) => ({ ref, words })), notice } }
      : { eligible: false, reason };
  }
  if (waiting) {
    return { eligible: false, reason: waiting.open ? `open dependency ${waiting.name}` : `dependency ${waiting.name} unreadable` };
  }
  if (children?.present) return childrenVerdict(children, depState);
  const builds = parseBuildsOn(issue.body, repo);
  if (builds.invalid.length) return { eligible: false, reason: `unparseable Builds on: ${builds.invalid.join(' ')}` };
  const action = approved ? 'implement' : 'plan';
  if (!builds.ref) return { eligible: true, action, builds_on: null };
  const v = buildsOn(builds.ref);
  if (v.status === 'blocked') return { eligible: false, reason: v.reason };
  return { eligible: true, action, builds_on: verdictToBuildsOn(builds.ref, v) };
}

// A non-blocked `Builds on:` verdict -> the `builds_on` open or done shape.
function verdictToBuildsOn(ref, v) {
  const name = refName(ref);
  if (v.status === 'done') return { ref: name, open: false };
  return { ref: name, open: true, pr: v.pr, head_ref: v.head_ref, head_sha: v.head_sha };
}

// Whether the `Builds on:` line is read at all. `evaluateIssue` reaches its parse only on this path:
// not an archive action, not a closed plan-approved issue, not the post-merge-check archive of an open
// plan-approved issue, not a plan-approved issue with a `Children:` line. `buildsOnState` asks here so
// a resumed claim and `builds-on` answer as a fresh claim does. `action` is the claim's, or undefined.
function readsBuildsOn(issue, repo, action) {
  if (action === 'archive') return false;
  const labels = labelNames(issue);
  if (!labels.includes('plan-approved')) return true;
  if (String(issue.state).toUpperCase() === 'CLOSED') return false;
  return !labels.includes('post-merge-check') && !parseChildren(issue.body, repo).present;
}

// The Children: rule for a plan-approved issue: archive once every child is closed.
function childrenVerdict({ refs, invalid }, depState) {
  if (invalid.length) return { eligible: false, reason: `unparseable Children: ${invalid.join(' ')}` };
  if (!refs.length) return { eligible: false, reason: 'empty Children: line' };
  for (const ref of refs) {
    const s = depState(ref);
    if (s === undefined) return { eligible: false, reason: `child ${refName(ref)} unreadable` };
    if (s === 'OPEN') return { eligible: false, reason: `open child ${refName(ref)}` };
  }
  return { eligible: true, action: 'archive' };
}

// Issue timeline events -> attempt number. Removals of factory-failed do not count.
export function attemptFromTimeline(events) {
  return 1 + events.filter((e) => e.event === 'labeled' && e.label?.name === FAILED).length;
}

// The first line of a trusted author's comment, undefined for any other event.
function trustedFirstLine(e) {
  if (e.event !== 'commented' || typeof e.body !== 'string' || !TRUSTED_ASSOCIATIONS.includes(e.author_association)) return undefined;
  return e.body.split('\n')[0].trim();
}

// A notice's first line is `Blocked on <ref>[, <ref>...].` (refs as owner/name#n). Returns the refs it
// names as rowKeys, or undefined for any other event.
const NOTICE_RE = /^Blocked on ([\w.-]+\/[\w.-]+#\d+(?:, [\w.-]+\/[\w.-]+#\d+)*)\.$/;
function noticeRefs(e) {
  const m = NOTICE_RE.exec(trustedFirstLine(e) ?? '');
  return m && m[1].split(', ').map((t) => {
    const [r, n] = t.split('#');
    return rowKey(r, Number(n));
  });
}

// True when the comment shows that a run acted on the owner's answer about the ref `key`: it starts
// `Dropped:`, or `Parked on <that ref>.` (owner/name#n, or #n in the issue's own repo).
const PARKED_RE = /^Parked on ([\w.-]+\/[\w.-]+)?#(\d+)\.(?:\s|$)/;
function usesUpAnswer(e, key, repo) {
  const line = trustedFirstLine(e) ?? '';
  if (line.startsWith('Dropped:')) return true;
  const m = PARKED_RE.exec(line);
  return Boolean(m) && rowKey(m[1] ?? repo, Number(m[2])) === key;
}

// What the issue timeline says about the owner question for the dead `Depends on:` refs ({repo, number}):
// 'answered' when every ref has an answer no run used up, 'none' when some ref needs a (new) notice,
// else 'asked' (see Dead dependencies in the header). A timeline that cannot be read gives undefined:
// blocked, no message, the next tick reads again.
export function readDeadDepNotice(gh, repo, number, refs) {
  let events;
  try {
    events = gh.timeline(repo, number);
  } catch {
    return undefined;
  }
  if (!Array.isArray(events)) return undefined;
  const isLabel = (e, kind) => e.event === kind && e.label?.name === 'needs-decision';
  const states = refs.map((ref) => {
    const key = rowKey(ref.repo, ref.number);
    let state = 'none'; // none -> asked -> labeled -> answered -> none
    for (const e of events) {
      if (state === 'none' && noticeRefs(e)?.includes(key)) state = 'asked';
      else if (state === 'asked' && isLabel(e, 'labeled')) state = 'labeled';
      else if (state === 'labeled' && isLabel(e, 'unlabeled')) state = 'answered';
      else if (state === 'answered' && usesUpAnswer(e, key, repo)) state = 'none';
    }
    return state === 'labeled' ? 'asked' : state;
  });
  if (states.every((s) => s === 'answered')) return 'answered';
  return states.includes('none') ? 'none' : 'asked';
}

// ---------- boundary (gh + filesystem + clock) ----------

const PR_FIELDS = 'state headRefName headRefOid authorAssociation headRepository { nameWithOwner } baseRepository { nameWithOwner }';
// The read fails closed: any extra open closing PR (a fork PR saying `Closes #n` included) gives
// `several open PRs`, and closing PRs past the first 10 are not seen.
const BUILDS_ON_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $number) {
      __typename
      ... on PullRequest { merged ${PR_FIELDS} }
      ... on Issue { state closedByPullRequestsReferences(first: 10, includeClosedPrs: false) { nodes { number ${PR_FIELDS} } } }
    }
  }
}`;

export function makeGh(run = defaultRun) {
  // `gh issue list/view --json` has no author association field, so issues come from the
  // REST API, which returns `author_association`. Entries with a `pull_request` key are PRs.
  const normalize = (i) => ({
    number: i.number,
    title: i.title,
    state: String(i.state).toUpperCase(),
    labels: (i.labels ?? []).map((l) => (typeof l === 'string' ? { name: l } : { name: l.name })),
    body: i.body ?? '',
    author: { login: i.user?.login },
    authorAssociation: i.author_association,
  });
  const list = (repo, labels, state) =>
    JSON.parse(run(['api', '--paginate', '--slurp', `repos/${repo}/issues?labels=${labels}&state=${state}&per_page=100`]) || '[]')
      .flat()
      .filter((i) => !i.pull_request)
      .map(normalize);
  return {
    listOpen: (repo) => list(repo, 'factory', 'open'),
    listClosedApproved: (repo) => list(repo, 'factory,plan-approved', 'closed'),
    // Empty output throws: an empty timeline would read as attempt 1.
    timeline(repo, n) {
      const pages = JSON.parse(run(['api', '--paginate', '--slurp', `repos/${repo}/issues/${n}/timeline?per_page=100`]));
      if (!Array.isArray(pages)) throw new Error(`timeline of ${repo}#${n} is not an array`);
      return pages.flat();
    },
    getIssue(repo, n) {
      const i = JSON.parse(run(['api', `repos/${repo}/issues/${n}`]));
      return i.pull_request ? null : normalize(i);
    },
    // PRs that closed the issue, [{repo: 'owner/name', number}]. Carries no merged state.
    closingPrs(repo, n) {
      const j = JSON.parse(run(['issue', 'view', String(n), '--repo', repo, '--json', 'closedByPullRequestsReferences']));
      return (j.closedByPullRequestsReferences ?? []).map((p) => ({
        repo: `${p.repository.owner.login}/${p.repository.name}`,
        number: p.number,
      }));
    },
    // Open PRs whose head branch is factory/<n>-archive (the stage 8 old-flow archive PR); returns PR numbers.
    openArchivePrs(repo, n) {
      const j = JSON.parse(run(['pr', 'list', '--repo', repo, '--state', 'open', '--head', `factory/${n}-archive`, '--json', 'number']));
      return j.map((p) => p.number);
    },
    issueState(repo, n) {
      const i = JSON.parse(run(['api', `repos/${repo}/issues/${n}`]));
      if (i.state === 'open') return 'OPEN';
      if (i.state !== 'closed') throw new Error(`unknown state ${i.state} for ${repo}#${n}`);
      if (!i.pull_request) {
        if (i.state_reason === 'not_planned') return 'CLOSED_NOT_PLANNED';
        return i.state_reason === 'duplicate' ? 'CLOSED_DUPLICATE' : 'CLOSED';
      }
      return i.pull_request.merged_at ? 'MERGED' : 'CLOSED_UNMERGED';
    },
    // One GraphQL read of a `Builds on:` ref: raw facts for buildsOnVerdict. A failed read throws.
    buildsOn(ref) {
      const [owner, name] = ref.repo.split('/');
      const out = JSON.parse(run([
        'api', 'graphql', '-f', `query=${BUILDS_ON_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${ref.number}`,
      ]));
      if (out?.errors?.length) throw new Error(`builds on read of ${refName(ref)} failed: ${out.errors[0]?.message}`);
      const node = out?.data?.repository?.issueOrPullRequest;
      const head = (p) => ({
        head_ref: p.headRefName,
        head_sha: p.headRefOid,
        head_repo: p.headRepository?.nameWithOwner ?? null,
        author_association: p.authorAssociation,
      });
      if (node?.__typename === 'PullRequest') {
        return { kind: 'pr', state: node.state, merged: Boolean(node.merged), ...head(node) };
      }
      if (node?.__typename === 'Issue') {
        const open_prs = (node.closedByPullRequestsReferences?.nodes ?? [])
          .filter((p) => p?.state === 'OPEN' && p.baseRepository?.nameWithOwner?.toLowerCase() === ref.repo.toLowerCase())
          .map((p) => ({ number: p.number, ...head(p) }));
        return { kind: 'issue', state: node.state, open_prs };
      }
      throw new Error(`${refName(ref)} is not an issue or pull request`);
    },
    listLabels: (repo) => JSON.parse(run(['label', 'list', '--repo', repo, '--limit', '1000', '--json', 'name']) || '[]').map((l) => l.name),
    createLabel(repo, { name, color, description }) {
      try {
        run(['label', 'create', name, '--repo', repo, '--color', color, '--description', description]);
      } catch (e) {
        if (!/already exists/i.test(`${e.stderr ?? ''}${e.message}`)) throw e;
      }
    },
    addLabel: (repo, n, name) => void run(['issue', 'edit', String(n), '--repo', repo, '--add-label', name]),
    removeLabel: (repo, n, name) => void run(['issue', 'edit', String(n), '--repo', repo, '--remove-label', name]),
    comment: (repo, n, body) => void run(['issue', 'comment', String(n), '--repo', repo, '--body', body]),
  };
}

function defaultRun(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// ---------- dashboard boundary (fetch + Keychain + clock) ----------

// URL must be https, or http for localhost / 127.0.0.1 only. Returns the origin+path or undefined.
export function resolveDashboardUrl(env = process.env) {
  const raw = (env.FACTORY_DASHBOARD_URL || DEFAULT_DASHBOARD_URL).trim();
  let u;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  const localHttp = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if (u.protocol !== 'https:' && !localHttp) return undefined;
  return raw.replace(/\/+$/, '');
}

// Env var first, then the Keychain through an injectable runner. Never throws, never logs the token.
export function resolveIngestToken(env = process.env, runSecurity = defaultSecurity) {
  const fromEnv = (env.FACTORY_INGEST_TOKEN ?? '').trim();
  if (fromEnv) return fromEnv;
  try {
    return String(runSecurity(['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'])).trim() || undefined;
  } catch {
    return undefined;
  }
}

function defaultSecurity(args) {
  return execFileSync('security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const shortError = (e) => {
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timeout';
  return String(e?.cause?.code ?? (e?.stderr || e?.message) ?? e).replace(/\s+/g, ' ').trim().slice(0, 80);
};

// post(event) resolves to the `dashboard` field value and writes one stderr line on anything but "sent".
// event: {event, run_id, repo, issue_number, action?, attempt?, occurred_at}. postStage(event) does the
// same for a stage event posted to /api/stage-events (body: see askFor).
export function makeDashboard({
  env = process.env, fetchImpl = globalThis.fetch, sleep = defaultSleep, runSecurity = defaultSecurity,
  timeoutMs = POST_TIMEOUT_MS, retryWaitsMs = RETRY_WAITS_MS,
} = {}) {
  let token; // resolved once per process, on first use
  let tokenResolved = false;
  const getToken = () => {
    if (!tokenResolved) {
      token = resolveIngestToken(env, runSecurity);
      tokenResolved = true;
    }
    return token;
  };
  // One sender for both endpoints. `what` names the event in the stderr line.
  const send = async (path, what, ev) => {
    const fail = (result) => {
      console.error(`pick-up: dashboard ${what} for ${ev.repo}#${ev.issue_number} ${result}`);
      return result;
    };
    const url = resolveDashboardUrl(env);
    if (!url) return fail('skipped: bad url');
    const bearer = getToken();
    if (!bearer) return fail('skipped: no token');
    const body = JSON.stringify(ev);
    let result = 'failed: unknown';
    for (let attempt = 0; attempt <= retryWaitsMs.length; attempt++) {
      let retry = true;
      try {
        const res = await fetchImpl(`${url}${path}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.status === 200 || res.status === 201) return 'sent';
        result = `failed: ${res.status}`;
        retry = res.status >= 500;
      } catch (e) {
        result = `failed: ${shortError(e)}`;
      }
      if (!retry || attempt === retryWaitsMs.length) break;
      await sleep(retryWaitsMs[attempt]);
    }
    return fail(result);
  };
  return {
    post: async (ev) => send('/api/runs', ev.event, ev),
    postStage: async (ev) => send('/api/stage-events', 'stage event', ev),
  };
}

// Dashboard failure never changes a command result, so a throwing sender is folded into the field.
async function sendEvent(d, ev) {
  try {
    return await d.dashboard.post(ev);
  } catch (e) {
    const result = `failed: ${shortError(e)}`;
    console.error(`pick-up: dashboard ${ev.event} for ${ev.repo}#${ev.issue_number} ${result}`);
    return result;
  }
}

export function makeDeps(env = process.env) {
  return {
    stateDir: env.FACTORY_HOME || join(homedir(), '.factory'),
    gh: makeGh(),
    dashboard: makeDashboard({ env }),
    now: () => Date.now(),
    claudeProjects: env.FACTORY_CLAUDE_PROJECTS || join(homedir(), '.claude', 'projects'),
  };
}

export const locksDir = (d) => join(d.stateDir, 'locks');
const expiredDir = (d) => join(d.stateDir, 'expired');
const lockPath = (d, repo, issue) => join(locksDir(d), lockName(repo, issue));
const iso = (d) => new Date(d.now()).toISOString();

// expired/ name `<lock>.<takenAtMs>.<uuid>` -> {lock, takenAtMs}. A #10 name `<lock>.<uuid>` has no
// take time and counts as taken at 0. Any other name -> null. Lock names may contain dots.
const TAKEN_RE = /^(.+?)(?:\.(\d+))?\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function parseTaken(name) {
  const m = TAKEN_RE.exec(name);
  return m && { lock: m[1], takenAtMs: Number(m[2] ?? 0) };
}

// {kind: 'gone'} | {kind: 'unreadable', reason, mtimeMs} | {kind: 'readable', claim}.
// `gone` is an entry that vanished after the listing or is not a folder.
export function inspectLock(dir) {
  let st;
  try {
    st = statSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return { kind: 'gone' };
    throw e;
  }
  if (!st.isDirectory()) return { kind: 'gone' };
  const unreadable = (reason) => ({ kind: 'unreadable', reason, mtimeMs: st.mtimeMs });
  let text;
  try {
    text = readFileSync(join(dir, 'claim.json'), 'utf8');
  } catch (e) {
    return unreadable(e.code === 'ENOENT' ? 'no claim.json' : 'claim.json cannot be read');
  }
  let claim;
  try {
    claim = JSON.parse(text);
  } catch {
    return unreadable('claim.json does not parse');
  }
  if (Number.isNaN(Date.parse(claim?.claimed_at))) return unreadable('claimed_at is not a date');
  return { kind: 'readable', claim };
}

// Stale = a readable claim more than 4 hours from now in either direction, or an unreadable lock
// folder whose mtime is more than 4 hours from now in either direction.
export function lockIsStale(lock, nowMs) {
  if (lock.kind === 'readable') return isStale(lock.claim.claimed_at, nowMs);
  if (lock.kind === 'unreadable') return Math.abs(nowMs - lock.mtimeMs) > STALE_MS;
  return false;
}

// Classifies a lock from inspectLock (not `gone`) -> {state, stop?}. `stop` is the usage limit stop
// read from the run's transcript ({transcript, resetsAtMs, rateLimitType, lastStage}) and is set for
// paused, resumable and limit-stale locks. A lock whose transcript is missing or does not end at the
// limit follows lockIsStale: running until claimed_at (or its folder mtime) is more than 4 hours
// from now in either direction.
// d.claudeProjects is the transcript folder; without it no transcript is read.
export function classifyLock(d, lock, nowMs = d.now()) {
  if (lock.kind === 'readable') {
    const { claim } = lock;
    const stop = claim.hand_started === true ? undefined : findLimitStop({
      projectsDir: d.claudeProjects, runId: claim.run_id, claimedAtMs: Date.parse(claim.claimed_at),
      sessionId: claim.session_id, cwd: claim.cwd,
    });
    if (stop) {
      if (nowMs - stop.resetsAtMs > STALE_MS) return { state: 'stale', stop };
      return { state: nowMs - stop.resetsAtMs >= RESUME_AFTER_MS ? 'resumable' : 'paused', stop };
    }
  }
  return { state: lockIsStale(lock, nowMs) ? 'stale' : 'running' };
}

// Moves a folder to expired/<lock>.<now>.<uuid> so only one claim handles it. The name carries the
// take time, since a rename keeps the folder mtime. Undefined when another claim took it first.
function takeLock(d, from, lock) {
  mkdirSync(expiredDir(d), { recursive: true });
  const taken = join(expiredDir(d), `${lock}.${d.now()}.${randomUUID()}`);
  try {
    renameSync(from, taken);
  } catch (e) {
    if (e.code === 'ENOENT') return undefined;
    throw e;
  }
  return taken;
}

// What a re-taken folder's issue looks like now. 'moved': a claim holds it, it has neither label, or it
// is not an issue. 'stuck': factory-running and no lock, so the sweep finishes it. 'finished':
// factory-failed, no factory-running and no lock, so a sweep finished it but nobody reported it.
// Lock, labels, lock again: a claim makes its lock before it adds the label, and a release removes the
// label before the lock.
function retakeState(d, { repo, issue }) {
  const held = () => existsSync(lockPath(d, repo, issue));
  if (held()) return 'moved';
  const found = d.gh.getIssue(repo, issue);
  if (!found) return 'moved';
  const names = labelNames(found);
  if (held()) return 'moved';
  if (names.includes(RUNNING)) return 'stuck';
  return names.includes(FAILED) ? 'finished' : 'moved';
}

export function ensureLabels(gh, repo) {
  const have = new Set(gh.listLabels(repo).map((n) => n.toLowerCase()));
  const created = [];
  for (const label of FACTORY_LABELS) {
    if (have.has(label.name.toLowerCase())) continue;
    gh.createLabel(repo, label);
    created.push(label.name);
  }
  return created;
}

function ignoreFailure(fn) {
  try {
    fn();
  } catch {
    /* label already absent */
  }
}

// ---------- commands ----------

function gatherIssues(d, repos) {
  const rows = [];
  repos.forEach((repo, order) => {
    const seen = new Set();
    for (const issue of [...d.gh.listOpen(repo), ...d.gh.listClosedApproved(repo)]) {
      if (seen.has(issue.number)) continue;
      seen.add(issue.number);
      rows.push({ repo, order, issue });
    }
  });
  rows.sort((a, b) => a.issue.number - b.issue.number || a.order - b.order);
  return rows;
}

// The verdict for a `Builds on:` ref; a read that throws is unreadable.
function readBuildsOn(d, ref) {
  try {
    return buildsOnVerdict(ref, d.gh.buildsOn(ref));
  } catch {
    return buildsOnVerdict(ref, undefined);
  }
}

function evaluateRows(d, rows) {
  const cache = new Map();
  const depState = (ref) => {
    const key = `${ref.repo}#${ref.number}`;
    if (!cache.has(key)) {
      let s;
      try {
        s = d.gh.issueState(ref.repo, ref.number);
      } catch {
        s = undefined;
      }
      cache.set(key, s);
    }
    return cache.get(key);
  };
  const buildsCache = new Map();
  const buildsOn = (ref) => {
    const key = refName(ref).toLowerCase();
    if (!buildsCache.has(key)) buildsCache.set(key, readBuildsOn(d, ref));
    return buildsCache.get(key);
  };
  // Whether a PR that closed the issue merged: true, false (none closed it, or none merged), or
  // undefined (the closing-PR read failed, or no PR merged and one PR's state was unreadable).
  // Cached per issue; only asked for a closed issue.
  const closingCache = new Map();
  const closingPrMerged = (issue, repo) => {
    const key = `${repo}#${issue.number}`;
    if (!closingCache.has(key)) {
      let merged;
      try {
        const states = d.gh.closingPrs(repo, issue.number).map((pr) => depState(pr));
        merged = states.includes('MERGED') ? true : states.includes(undefined) ? undefined : false;
      } catch {
        merged = undefined;
      }
      closingCache.set(key, merged);
    }
    return closingCache.get(key);
  };
  // Whether an old-flow archive PR (factory/<n>-archive) is open. A failed read reads as true, so the
  // `needs-pr-read` skip stays. Cached per issue; asked only after a merged closing PR.
  const archivePrCache = new Map();
  const archivePrOpen = (issue, repo) => {
    const key = `${repo}#${issue.number}`;
    if (!archivePrCache.has(key)) {
      let open;
      try {
        open = d.gh.openArchivePrs(repo, issue.number).length > 0;
      } catch {
        open = true;
      }
      archivePrCache.set(key, open);
    }
    return archivePrCache.get(key);
  };
  // Lifts the `needs-pr-read` skip: a closing PR merged and no old-flow archive PR is open.
  const closedByMergedPr = (issue, repo) => closingPrMerged(issue, repo) === true && !archivePrOpen(issue, repo);
  return rows.map((r) => ({
    ...r,
    result: evaluateIssue(r.issue, r.repo, {
      hasLock: existsSync(lockPath(d, r.repo, r.issue.number)),
      depState,
      buildsOn,
      closingPrMerged: (issue) => closingPrMerged(issue, r.repo),
      closedByMergedPr: (issue) => closedByMergedPr(issue, r.repo),
      deadDepNotice: (issue, refs) => readDeadDepNotice(d.gh, r.repo, issue.number, refs),
    }),
  }));
}

const ASK_OPTIONS = (many) => [
  `Go on without ${many ? 'them' : 'it'}: the next run takes ${many ? 'them' : 'it'} off the \`Depends on:\` line and continues.`,
  'Wait for other work: name the issue or PR in the answer, and the next run puts it on the line instead.',
  'Drop this issue: the next run closes it as not planned.',
];

// The owner question for an issue whose `Depends on:` refs are dead: {comment, event}. The comment
// starts with the notice line readDeadDepNotice looks for. The event is the dashboard's stage event
// (strict contract: id, repo, issue_number, stage, waiting_reason, summary, question, occurred_at).
function askFor(d, e, runId) {
  const refs = e.result.ask.refs;
  const names = refs.map((r) => r.ref).join(', ');
  const sentences = refs.map((r) => `${r.ref} is ${r.words}, so it did not deliver the work this issue waits for.`);
  const options = ASK_OPTIONS(refs.length > 1);
  const comment = [
    `Blocked on ${names}.`,
    sentences.join('\n'),
    `Options:\n${options.map((o, i) => `${i + 1}. ${o}`).join('\n')}`,
    'Answer in the factory dashboard, or comment `Answer: <option>` here and then remove `needs-decision`. When that label is not on the issue yet, a later run adds it, and you remove it then. You can also reopen the closed one or edit the `Depends on:` line yourself, then remove `needs-decision`. When the line also names open work, the next run starts once that work is done.',
    `Run ${runId}.`,
  ].join('\n\n');
  const event = {
    id: randomUUID(),
    repo: e.repo,
    issue_number: e.issue.number,
    stage: 'waiting',
    waiting_reason: 'question',
    summary: `Blocked on ${names}. ${sentences.join(' ')}`.slice(0, 2000),
    question: {
      text: `${e.repo}#${e.issue.number} waits for work that was not delivered: ${refs.map((r) => `${r.ref} is ${r.words}`).join('; ')}. How should the factory go on?`.slice(0, 2000),
      options,
    },
    occurred_at: iso(d),
  };
  return { comment, event };
}

// Asks the owner about every evaluated issue that has result.ask (see Dead dependencies in the header).
// Returns the `skipped` entries.
async function askOwners(d, evaluated, runId) {
  const out = [];
  for (const e of evaluated) {
    if (!e.result.ask) continue;
    const base = { repo: e.repo, issue: e.issue.number };
    try {
      const { comment, event } = askFor(d, e, runId);
      ensureLabels(d.gh, e.repo);
      if (e.result.ask.notice === 'none') d.gh.comment(e.repo, e.issue.number, comment);
      const sent = await d.dashboard.postStage(event);
      if (sent !== 'sent') throw new Error(`dashboard ${sent}`);
      d.gh.addLabel(e.repo, e.issue.number, 'needs-decision');
      out.push({ ...base, reason: `asked the owner: ${e.result.reason}` });
    } catch (err) {
      out.push({ ...base, reason: `could not ask the owner (${shortError(err)}): ${e.result.reason}` });
    }
  }
  return out;
}

// The stale locks of the given repos, read-only: [{lock, repo, issue, run_id, claimed_at, age_minutes,
// paused_until?}] for a readable claim, [{lock, repo, issue, run_id: null, claimed_at: null, reason,
// changed_at, age_minutes}] for an unreadable lock. Only locks/ is read; nothing is moved or sent.
function staleLocks(d, repos) {
  const out = [];
  for (const f of lockFolders(d, repos)) {
    const lock = inspectLock(f.path);
    if (lock.kind === 'gone') continue;
    const { state, stop } = classifyLock(d, lock);
    if (state !== 'stale') continue;
    const base = { lock: f.name, repo: f.repo, issue: f.issue };
    if (lock.kind === 'readable') {
      const { claim } = lock;
      out.push({
        ...base, run_id: claim.run_id, claimed_at: claim.claimed_at,
        age_minutes: Math.floor((d.now() - Date.parse(claim.claimed_at)) / 60000),
        ...(stop ? { paused_until: new Date(stop.resetsAtMs).toISOString() } : {}),
      });
    } else {
      out.push({
        ...base, run_id: null, claimed_at: null, reason: lock.reason,
        changed_at: new Date(lock.mtimeMs).toISOString(),
        age_minutes: Math.floor((d.now() - lock.mtimeMs) / 60000),
      });
    }
  }
  return out;
}

// candidates and skipped are the issues; stale is the read-only list of the repos' stale locks.
export function cmdList(d, { repos }) {
  const evaluated = withPriority(evaluateRows(d, gatherIssues(d, repos)));
  return {
    candidates: evaluated
      .filter((e) => e.result.eligible)
      .sort(byPickUpOrder)
      .map((e) => ({
        repo: e.repo,
        issue: e.issue.number,
        title: e.issue.title,
        action: e.result.action,
        builds_on: e.result.builds_on ?? null,
        priority: e.priority,
        effective_priority: e.effective_priority,
        ...(e.priority_from ? { priority_from: e.priority_from } : {}),
      })),
    skipped: evaluated
      .filter((e) => !e.result.eligible)
      .map((e) => ({ repo: e.repo, issue: e.issue.number, reason: e.result.reason })),
    stale: staleLocks(d, repos),
  };
}

// Sweeps locks/ and the folders a killed sweep left in expired/. Inspect, staleness check and take
// run back to back with no await or gh call between them, so two claims handle each folder once.
async function handleStale(d, repos, dryRun) {
  const stale = [];
  const list = (dir) => (existsSync(dir) ? readdirSync(dir) : []);
  const found = [
    ...list(locksDir(d)).map((name) => ({ path: join(locksDir(d), name), name })),
    ...list(expiredDir(d)).flatMap((n) => {
      const t = parseTaken(n);
      return t ? [{ path: join(expiredDir(d), n), name: t.lock, takenAtMs: t.takenAtMs }] : [];
    }),
  ];
  for (const { path, name, takenAtMs } of found) {
    const lock = inspectLock(path);
    if (lock.kind === 'gone') continue;
    // A folder in locks/ is stale by its claim or mtime; one left in expired/ by its take time.
    const retake = takenAtMs !== undefined;
    const { state, stop } = classifyLock(d, lock);
    if (retake ? Math.abs(d.now() - takenAtMs) <= STALE_MS : state !== 'stale') continue;
    let entry;
    let body;
    if (lock.kind === 'readable' && stop) {
      const { claim } = lock;
      const resetAt = new Date(stop.resetsAtMs).toISOString();
      entry = { lock: name, repo: claim.repo, issue: claim.issue, run_id: claim.run_id, claimed_at: claim.claimed_at, paused_until: resetAt };
      body = `Factory run ${claim.run_id} claimed this issue at ${claim.claimed_at}, stopped at the Claude usage limit, reset at ${resetAt}, and was not resumed within 4 hours. Marked factory-failed. Remove the label to retry.`;
    } else if (lock.kind === 'readable') {
      const { claim } = lock;
      entry = { lock: name, repo: claim.repo, issue: claim.issue, run_id: claim.run_id, claimed_at: claim.claimed_at };
      body = `Factory run ${claim.run_id} claimed this issue at ${claim.claimed_at} and did not release it within 4 hours. Marked factory-failed. Remove the label to retry.`;
    } else {
      const changedAt = new Date(lock.mtimeMs).toISOString();
      entry = { lock: name, ...matchLockName(name, repos), reason: lock.reason, changed_at: changedAt };
      body = `A factory run left an unreadable lock on this issue (${lock.reason}), last changed at ${changedAt}, more than 4 hours ago. Marked factory-failed. Remove the label to retry.`;
    }
    let taken;
    if (!dryRun) {
      taken = takeLock(d, path, name);
      if (!taken) continue;
    }
    let seen = 'stuck';
    try {
      if (retake && entry.repo) seen = retakeState(d, entry);
      if (seen === 'moved') {
        if (taken) rmSync(taken, { recursive: true, force: true });
        continue;
      }
      stale.push(entry);
      if (dryRun) continue;
      if (entry.repo && seen === 'stuck') {
        // factory-running goes last: retakeState reads it, so a retry after any partial run finishes the issue.
        ensureLabels(d.gh, entry.repo);
        d.gh.addLabel(entry.repo, entry.issue, FAILED);
        d.gh.comment(entry.repo, entry.issue, body);
        ignoreFailure(() => d.gh.removeLabel(entry.repo, entry.issue, RUNNING));
        const after = d.gh.getIssue(entry.repo, entry.issue);
        if (after && labelNames(after).includes(RUNNING)) throw new Error(`${RUNNING} is still on ${entry.repo}#${entry.issue}`);
      }
    } catch (err) {
      if (taken) {
        try {
          renameSync(taken, path); // the next tick retries, as before the take
        } catch {
          /* another claim relocked the issue; keep its lock */
        }
      }
      throw err;
    }
    rmSync(taken, { recursive: true, force: true });
    if (entry.run_id) {
      entry.dashboard = await sendEvent(d, {
        run_id: entry.run_id, repo: entry.repo, issue_number: entry.issue, event: 'expired', occurred_at: iso(d),
      });
    }
  }
  return stale;
}

// Runs the stale sweep on its own: no `armed` check, no claim. Without repos it uses every lane repo
// (static lanes plus projects-lane.json).
export async function cmdSweep(d, { repos = [], dryRun = false } = {}) {
  let used = repos;
  let warnings = [];
  if (!used.length) {
    const config = readProjectsConfig(d.stateDir);
    warnings = config.warnings;
    used = [...new Set(buildLanes({ codyssey: '', projects: config.repos }).flatMap((l) => l.repos.map((r) => r.repo)))];
  }
  const stale = await handleStale(d, used, dryRun);
  return { status: 'swept', dry_run: dryRun, repos: used, stale, ...(warnings.length ? { warnings } : {}) };
}

// Lock folders of the given repos as [{name, repo, issue, path}], sorted by folder name.
function lockFolders(d, repos) {
  if (!existsSync(locksDir(d))) return [];
  return readdirSync(locksDir(d)).sort().flatMap((name) => {
    const m = matchLockName(name, repos);
    return m ? [{ name, ...m, path: join(locksDir(d), name) }] : [];
  });
}

// The claim output's `parent` (`owner/name#n` or null) and `children` (`owner/name#n` strings).
function familyOf(body, repo) {
  const { ref } = parseParent(body, repo);
  return { parent: ref ? refName(ref) : null, children: parseChildren(body, repo).refs.map(refName) };
}

// The `builds_on` value for an issue body, read fresh because the PR head may have moved. Paths that
// do not read the line (see `readsBuildsOn`) give null, garbled line or not.
function buildsOnState(d, issue, repo, action) {
  if (!readsBuildsOn(issue, repo, action)) return null;
  const { ref, invalid } = parseBuildsOn(issue.body, repo);
  if (invalid.length) return { ref: null, blocked: `unparseable Builds on: ${invalid.join(' ')}` };
  if (!ref) return null;
  const v = readBuildsOn(d, ref);
  if (v.status === 'blocked') return { ref: refName(ref), blocked: v.reason };
  return verdictToBuildsOn(ref, v);
}

// A run's view of its own claim age (see the header). Reads claim.json only; writes nothing.
export function cmdAge(d, { repo, issue, runId }) {
  const lock = lockName(repo, issue);
  const found = inspectLock(lockPath(d, repo, issue));
  if (found.kind === 'gone') return { status: 'not_claimed', lock };
  if (found.kind === 'unreadable') return { status: 'unreadable', lock, reason: found.reason };
  const { claim } = found;
  if (claim.run_id !== runId) {
    return { status: 'other_run', lock, run_id: claim.run_id, claimed_at: claim.claimed_at };
  }
  const ageMs = d.now() - Date.parse(claim.claimed_at);
  return {
    status: 'held',
    lock,
    run_id: claim.run_id,
    claimed_at: claim.claimed_at,
    age_minutes: Math.floor(ageMs / 60000),
    limit_minutes: OWN_LIMIT_MS / 60000,
    stale_minutes: STALE_MS / 60000,
    over: Math.abs(ageMs) >= OWN_LIMIT_MS,
  };
}

// `builds-on` prints one issue's `builds_on`, open or closed. A missing issue or a PR throws.
export function cmdBuildsOn(d, { repo, issue }) {
  let found;
  try {
    found = d.gh.getIssue(repo, issue);
  } catch (e) {
    throw isNotFound(e) ? new Error(`${repo}#${issue} not found`) : new Error(oneLine(e));
  }
  if (!found) throw new Error(`${repo}#${issue} not found`);
  return { repo, issue, builds_on: buildsOnState(d, found, repo) };
}

// Takes over a resumable lock for a new run: {status: 'claimed', resumed: true, ...} or undefined when
// another claim adopted it first (EEXIST on adopted-<old run id>). Same repo, issue, action and
// attempt; new run_id and claimed_at; `resumed_from` names the old run.
async function adoptLock(d, found, { runId, dryRun, stale, handStarted }) {
  const { path, repo, issue, claim, classified: { stop } } = found;
  const oldRunId = claim.run_id;
  const adoptedAt = iso(d);
  const resetsAt = new Date(stop.resetsAtMs).toISOString();
  if (!dryRun) {
    try {
      mkdirSync(join(path, `adopted-${oldRunId}`));
    } catch (err) {
      if (err.code === 'EEXIST') return undefined;
      throw err;
    }
  }
  let title;
  let family; // {parent, children} from the same read; omitted when the read failed
  let buildsOn; // {builds_on} from a fresh read of the ref; omitted when the issue read failed
  try {
    const read = d.gh.getIssue(repo, issue);
    title = read?.title;
    if (read) {
      family = familyOf(read.body, repo);
      buildsOn = { builds_on: buildsOnState(d, read, repo, claim.action) };
    }
  } catch {
    /* the title, family and builds_on are only a convenience */
  }
  const next = { ...claim, run_id: runId, claimed_at: adoptedAt, resumed_from: oldRunId };
  const writeClaim = (value) => {
    const tmp = join(path, `claim.json.${randomUUID()}.tmp`);
    writeFileSync(tmp, JSON.stringify(value, null, 2));
    renameSync(tmp, join(path, 'claim.json'));
  };
  if (!dryRun) {
    try {
      writeClaim({ repo: claim.repo, issue: claim.issue, action: claim.action, attempt: claim.attempt, run_id: runId, claimed_at: adoptedAt, resumed_from: oldRunId, ...(handStarted ? { hand_started: true } : {}) });
      d.gh.comment(
        repo,
        issue,
        `Factory run ${oldRunId} stopped at the Claude usage limit (${stop.rateLimitType ?? 'unknown'}, resets ${resetsAt}). Resumed by factory run ${runId} at ${adoptedAt}. Action: ${claim.action}. Last stage reported: ${stop.lastStage ?? 'none'}.`
      );
    } catch (err) {
      writeClaim(claim); // the next tick retries, as before the adoption
      rmSync(join(path, `adopted-${oldRunId}`), { recursive: true, force: true });
      throw err;
    }
    await sendEvent(d, { run_id: oldRunId, repo, issue_number: issue, event: 'released', occurred_at: adoptedAt });
  }
  const dashboard = dryRun
    ? 'skipped: dry run'
    : await sendEvent(d, {
        run_id: runId, repo, issue_number: issue, event: 'claimed', action: next.action, attempt: next.attempt, resumed_from: oldRunId, occurred_at: adoptedAt,
      });
  return {
    status: 'claimed',
    resumed: true,
    resumed_from: oldRunId,
    stopped_at_limit: {
      resets_at: resetsAt,
      rate_limit_type: stop.rateLimitType ?? null,
      transcript: stop.transcript,
      last_stage: stop.lastStage ?? null,
    },
    repo,
    issue,
    ...(title === undefined ? {} : { title }),
    ...(family ?? {}),
    ...(buildsOn ?? {}),
    action: next.action,
    attempt: next.attempt,
    run_id: runId,
    dry_run: dryRun,
    dashboard,
    stale,
  };
}

// Why a resumable lock must not be resumed, from its issue: 'gone', 'no longer labelled factory' or
// 'closed' (a closed issue is fine for an archive action). Undefined when it can be resumed. An
// unreadable issue is not a reason to drop the lock.
function dropReason(d, { repo, issue }, action) {
  let found;
  try {
    found = d.gh.getIssue(repo, issue);
  } catch {
    return undefined;
  }
  if (!found) return 'gone';
  if (!labelNames(found).includes('factory')) return 'no longer labelled factory';
  if (String(found.state).toUpperCase() === 'CLOSED' && action !== 'archive') return 'closed';
  return undefined;
}

// Releases a resumable lock whose issue is not worth resuming, like cmdRelease does for the old run.
// False when another claim holds the adopted-<old run id> marker.
async function dropLock(d, { path, repo, issue, claim, classified: { stop } }, reason, dryRun) {
  if (!dryRun) {
    try {
      mkdirSync(join(path, `adopted-${claim.run_id}`));
    } catch (err) {
      if (err.code === 'EEXIST') return false;
      throw err;
    }
    const at = iso(d);
    ignoreFailure(() => d.gh.removeLabel(repo, issue, RUNNING));
    ignoreFailure(() => d.gh.comment(
      repo,
      issue,
      `Factory run ${claim.run_id} stopped at the Claude usage limit (resets ${new Date(stop.resetsAtMs).toISOString()}). The issue is ${reason}, so it was not resumed. Lock released at ${at}.`
    ));
    rmSync(path, { recursive: true, force: true });
    await sendEvent(d, { run_id: claim.run_id, repo, issue_number: issue, event: 'released', occurred_at: at });
  }
  return true;
}

// The first resumable lock of the --repo repos (only that issue's lock under --only), adopted for
// this run. A resumable lock whose issue is gone, lost its factory label, or is closed for a
// non-archive action is released instead and pushed to `dropped`. Undefined when none is
// resumable or each one was taken by another claim first.
async function adoptResumable(d, { repos, runId, only, dryRun, handStarted }, stale, dropped) {
  const folders = only
    ? [{ name: lockName(only.repo, only.issue), repo: only.repo, issue: only.issue, path: lockPath(d, only.repo, only.issue) }]
    : lockFolders(d, repos);
  for (const f of folders) {
    const lock = inspectLock(f.path);
    if (lock.kind !== 'readable') continue;
    const classified = classifyLock(d, lock);
    if (classified.state !== 'resumable') continue;
    const found = { ...f, claim: lock.claim, classified };
    const reason = dropReason(d, f, lock.claim.action);
    if (reason) {
      if (await dropLock(d, found, reason, dryRun)) dropped.push({ repo: f.repo, issue: f.issue, run_id: lock.claim.run_id, reason });
      continue;
    }
    const out = await adoptLock(d, found, { runId, dryRun, stale, handStarted });
    if (out) return out;
  }
  return undefined;
}

// handStarted marks the claim for an interactive session (never paused or resumed); it defaults to
// whether --only was given. The Run now dispatcher claims with `only` and handStarted false, so a lane
// tick can resume its run after a usage limit. `session` ({id, cwd}) pins the run's session: claim.json
// then holds session_id and cwd, and findLimitStop reads exactly that transcript.
export async function cmdClaim(d, { repos, runId, only, dryRun, handStarted = Boolean(only), session }) {
  if (!only && !existsSync(join(d.stateDir, 'armed'))) return { status: 'not_armed' };
  const stale = await handleStale(d, repos, dryRun);
  const dropped = [];
  const withDropped = (out) => (dropped.length ? { ...out, dropped } : out);
  const resumed = await adoptResumable(d, { repos, runId, only, dryRun, handStarted }, stale, dropped);
  if (resumed) return withDropped(resumed);

  let rows;
  if (only) {
    const one = d.gh.getIssue(only.repo, only.issue);
    if (!one) return withDropped({ status: 'none', reason: 'not an issue', stale });
    rows = [{ repo: only.repo, order: 0, issue: one }];
  } else {
    rows = gatherIssues(d, repos);
  }
  const evaluated = withPriority(evaluateRows(d, rows));
  const eligible = evaluated.filter((e) => e.result.eligible).sort(byPickUpOrder);
  if (only && !eligible.length) return withDropped({ status: 'none', reason: evaluated[0].result.reason, stale });

  // An issue whose timeline cannot be read is skipped before its lock, so it stays eligible for
  // the next tick and does not hold back the issues after it.
  const skipped = only || dryRun ? [] : await askOwners(d, evaluated, runId);
  const withSkipped = (out) => withDropped(skipped.length ? { ...out, skipped } : out);
  mkdirSync(locksDir(d), { recursive: true });
  for (const e of eligible) {
    const dir = lockPath(d, e.repo, e.issue.number);
    let attempt;
    try {
      attempt = attemptFromTimeline(d.gh.timeline(e.repo, e.issue.number));
    } catch (err) {
      const reason = `attempt unknown: ${shortError(err)}`;
      if (only) return withDropped({ status: 'none', reason, stale });
      skipped.push({ repo: e.repo, issue: e.issue.number, reason });
      continue;
    }
    try {
      mkdirSync(dir); // atomic claim: fails with EEXIST when another run holds it
    } catch (err) {
      if (err.code === 'EEXIST') continue;
      throw err;
    }
    const claimedAt = iso(d);
    const action = e.result.action;
    try {
      writeFileSync(
        join(dir, 'claim.json'),
        JSON.stringify({ repo: e.repo, issue: e.issue.number, action, attempt, run_id: runId, claimed_at: claimedAt, ...(handStarted ? { hand_started: true } : {}), ...(session ? { session_id: session.id, cwd: session.cwd } : {}) }, null, 2)
      );
      ensureLabels(d.gh, e.repo);
      d.gh.addLabel(e.repo, e.issue.number, RUNNING);
      // A claim answers a Run now request, so the label goes whether a lane tick or the dispatcher claimed.
      if (labelNames(e.issue).includes(RUN_NOW)) ignoreFailure(() => d.gh.removeLabel(e.repo, e.issue.number, RUN_NOW));
      d.gh.comment(
        e.repo,
        e.issue.number,
        `Claimed by factory run ${runId} at ${claimedAt}. Action: ${action}.${dryRun ? ' Dry run: no work will be done.' : ''}`
      );
    } catch (err) {
      rmSync(dir, { recursive: true, force: true });
      throw err;
    }
    const dashboard = dryRun
      ? 'skipped: dry run'
      : await sendEvent(d, {
          run_id: runId, repo: e.repo, issue_number: e.issue.number, event: 'claimed', action, attempt, occurred_at: claimedAt,
        });
    return withSkipped({
      status: 'claimed',
      repo: e.repo,
      issue: e.issue.number,
      title: e.issue.title,
      ...familyOf(e.issue.body, e.repo),
      builds_on: e.result.builds_on ?? null,
      action,
      attempt,
      run_id: runId,
      dry_run: dryRun,
      dashboard,
      stale,
    });
  }
  return withSkipped({ status: 'none', stale });
}

// Stop labels a run adds at a stop. A run that added one since its claim must also have posted a stop
// comment that names its run id (playbooks/factory.md, Stop comment). The timeline is chronological:
// the boundary is the run's claim (or resume) comment, else claimed_at.
export const STOP_LABELS = ['needs-plan-approval', 'needs-decision', 'needs-pr-read', FAILED];

export function missingStopComment(timeline, runId, claimedAt) {
  const isComment = (e) => e.event === 'commented';
  const claimIdx = timeline.findLastIndex(
    (e) => isComment(e) && typeof e.body === 'string' && (e.body.startsWith(`Claimed by factory run ${runId} `) || e.body.includes(`Resumed by factory run ${runId} `))
  );
  const after = claimIdx >= 0
    ? timeline.slice(claimIdx + 1)
    : timeline.filter((e) => Date.parse(e.created_at) > Date.parse(claimedAt));
  const stopLabels = [...new Set(after.filter((e) => e.event === 'labeled' && STOP_LABELS.includes(e.label?.name)).map((e) => e.label.name))];
  if (stopLabels.length === 0) return [];
  const hasComment = after.some((e) => isComment(e) && typeof e.body === 'string' && e.body.includes(runId));
  return hasComment ? [] : stopLabels;
}

export async function cmdRelease(d, { repo, issue, runId }) {
  const dir = lockPath(d, repo, issue);
  if (!existsSync(dir)) return { status: 'not_claimed' };
  let claim;
  try {
    claim = JSON.parse(readFileSync(join(dir, 'claim.json'), 'utf8'));
  } catch {
    claim = {};
  }
  if (claim.run_id !== runId) return { status: 'not_owner' };
  // Fail closed: an unreadable timeline throws and keeps the lock and `factory-running`.
  const missing = missingStopComment(d.gh.timeline(repo, issue), runId, claim.claimed_at);
  if (missing.length) {
    return {
      status: 'stop_comment_missing',
      repo,
      issue,
      stop_labels: missing,
      message: `Not released: ${missing.join(', ')} was added after the claim, but no issue comment contains the run id ${runId}. Post the stop comment (it must contain the run id), then release again.`,
    };
  }
  ignoreFailure(() => d.gh.removeLabel(repo, issue, RUNNING));
  const releasedAt = iso(d);
  d.gh.comment(repo, issue, `Released by factory run ${runId} at ${releasedAt}.`);
  rmSync(dir, { recursive: true, force: true });
  const dashboard = await sendEvent(d, {
    run_id: runId, repo, issue_number: issue, event: 'released', occurred_at: releasedAt,
  });
  return { status: 'released', repo, issue, dashboard };
}

// The first lock of the given repos that is running or paused, in folder name order. Resumable and
// stale locks are not busy: claim handles them. A lock folder that matches none of the repos is not
// this lane's. An unreadable lock (claim.json missing or broken) is not busy either: the lane goes on
// and claims another issue, and the lock still blocks its own issue until the stale sweep.
// Every call also posts a `paused` event for each paused lock of the repos, not only the first; the
// dashboard ignores a repeat. A dashboard failure does not change the result.
// The result also carries `stale` (always present): the repos' stale locks, read-only (see staleLocks).
export async function cmdBusy(d, { repos }) {
  let busy;
  const paused = [];
  for (const f of lockFolders(d, repos)) {
    const lock = inspectLock(f.path);
    if (lock.kind !== 'readable') continue;
    const { state, stop } = classifyLock(d, lock);
    if (state !== 'running' && state !== 'paused') continue;
    const pausedUntil = state === 'paused' ? new Date(stop.resetsAtMs).toISOString() : undefined;
    if (state === 'paused') paused.push({ f, runId: lock.claim.run_id, pausedUntil });
    busy ??= {
      busy: true,
      lock: f.name,
      claimed_at: lock.claim.claimed_at,
      state,
      ...(state === 'paused' ? { paused_until: pausedUntil } : {}),
    };
  }
  for (const { f, runId, pausedUntil } of paused) {
    await sendEvent(d, {
      run_id: runId, repo: f.repo, issue_number: f.issue, event: 'paused', paused_until: pausedUntil, occurred_at: iso(d),
    });
  }
  const stale = staleLocks(d, repos);
  return busy ? { ...busy, stale } : { busy: false, stale };
}

// `family` prints one issue's parent (its `Parent:` line) and children (its `Children:` line, in
// that order). A relative that cannot be read is printed with state `unreadable` and a one-line
// error. Bad tokens on those two lines go to `invalid`. A missing issue or a PR throws.
const oneLine = (e) => String(e?.stderr || e?.message || e).trim().split('\n')[0];
const isNotFound = (e) => /HTTP 404|Not Found/i.test(`${e?.stderr ?? ''} ${e?.message ?? ''}`);

export function cmdFamily(d, { repo, issue }) {
  let found;
  try {
    found = d.gh.getIssue(repo, issue);
  } catch (e) {
    throw isNotFound(e) ? new Error(`${repo}#${issue} not found`) : new Error(oneLine(e));
  }
  if (!found) throw new Error(`${repo}#${issue} not found`);
  const relative = (ref) => {
    const base = { ref: refName(ref), number: ref.number };
    try {
      const r = d.gh.getIssue(ref.repo, ref.number);
      if (!r) return { ...base, state: 'unreadable', error: 'not an issue (a pull request or missing)' };
      return { ...base, title: r.title, state: r.state.toLowerCase(), labels: labelNames(r) };
    } catch (e) {
      return { ...base, state: 'unreadable', error: oneLine(e) };
    }
  };
  const parent = parseParent(found.body, repo);
  const children = parseChildren(found.body, repo);
  return {
    ref: `${repo}#${issue}`,
    title: found.title,
    state: found.state.toLowerCase(),
    parent: parent.ref && relative(parent.ref),
    children: children.refs.map(relative),
    invalid: { parent: parent.invalid, children: children.invalid },
  };
}

// `lint` reports broken link lines on the open `factory` issues of `repos`. Relatives (parents and
// listed children) may be closed or live in another repo; each is read once, errors included.
export function cmdLint(d, { repos }) {
  const subjects = repos.flatMap((repo) => d.gh.listOpen(repo).map((i) => ({ repo, i })));
  const cache = new Map(subjects.map(({ repo, i }) => [`${repo}#${i.number}`, { issue: i }]));
  const read = (ref) => {
    const key = refName(ref);
    if (!cache.has(key)) {
      try {
        const r = d.gh.getIssue(ref.repo, ref.number);
        cache.set(key, r ? { issue: r } : { error: 'not an issue (a pull request or missing)' });
      } catch (e) {
        cache.set(key, { error: oneLine(e) });
      }
    }
    return cache.get(key);
  };
  const problems = [];
  const unreadable = (ref, got) => problems.push({ kind: 'unreadable', ref: refName(ref), error: got.error });
  for (const { repo, i } of subjects) {
    const ref = `${repo}#${i.number}`;
    const depends = parseDependsOn(i.body, repo);
    const children = parseChildren(i.body, repo);
    const parent = parseParent(i.body, repo);
    for (const [line, bad] of [['Parent', parent.invalid], ['Children', children.invalid], ['Depends on', depends.invalid]]) {
      if (bad.length) problems.push({ kind: 'unparseable', ref, line, tokens: bad });
    }
    if (parent.ref) {
      const got = read(parent.ref);
      if (got.error) unreadable(parent.ref, got);
      else if (!parseChildren(got.issue.body, parent.ref.repo).refs.some((c) => refName(c) === ref)) {
        problems.push({ kind: 'missing-from-parent', ref, parent: refName(parent.ref) });
      }
    }
    for (const child of children.refs) {
      const got = read(child);
      if (got.error) {
        unreadable(child, got);
        continue;
      }
      const childParent = parseParent(got.issue.body, child.repo).ref;
      if (!childParent || refName(childParent) !== ref) {
        problems.push({ kind: 'parent-mismatch', ref, child: refName(child), child_parent: childParent && refName(childParent) });
      }
    }
  }
  const at = (ref) => {
    const [r, n] = ref.split('#');
    return [r, Number(n)];
  };
  const unique = [...new Map(problems.map((p) => [JSON.stringify(p), p])).values()];
  return unique.sort((a, b) => {
    const [ar, an] = at(a.ref);
    const [br, bn] = at(b.ref);
    return (ar < br ? -1 : ar > br ? 1 : 0) || an - bn || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0);
  });
}

// ---------- CLI ----------

const REPO_RE = /^[\w.-]+\/[\w.-]+$/;

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  if (!['list', 'claim', 'release', 'busy', 'sweep', 'family', 'builds-on', 'lint', 'age'].includes(cmd)) {
    throw new UsageError('command must be list, claim, release, busy, sweep, family, builds-on, lint or age');
  }
  const o = { cmd, repos: [], dryRun: false };
  for (let i = 0; i < rest.length; i++) {
    const f = rest[i];
    const val = () => {
      if (i + 1 >= rest.length) throw new UsageError(`${f} needs a value`);
      return rest[++i];
    };
    if (f === '--repo') {
      const r = val();
      if (!REPO_RE.test(r)) throw new UsageError(`bad repo: ${r}`);
      o.repos.push(r);
    } else if (f === '--run-id') o.runId = val();
    else if (f === '--issue') {
      const n = val();
      if (!/^\d+$/.test(n)) throw new UsageError(`bad issue number: ${n}`);
      o.issue = Number(n);
    } else if (f === '--only') {
      const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(val());
      if (!m) throw new UsageError('--only must look like owner/name#n');
      o.only = { repo: m[1], issue: Number(m[2]) };
    } else if (f === '--dry-run') o.dryRun = true;
    else throw new UsageError(`unknown flag: ${f}`);
  }
  if (cmd === 'sweep' && (o.only || o.runId || o.issue !== undefined)) {
    throw new UsageError('sweep takes only --repo and --dry-run');
  }
  if (cmd !== 'sweep' && !o.repos.length) throw new UsageError('at least one --repo is required');
  if (cmd === 'family' || cmd === 'builds-on') {
    if (o.issue === undefined) throw new UsageError('--issue is required');
    if (o.repos.length !== 1) throw new UsageError(`${cmd} takes exactly one --repo`);
    if (o.only || o.dryRun || o.runId) throw new UsageError(`${cmd} takes only --repo and --issue`);
  }
  if (cmd === 'age') {
    if (o.issue === undefined) throw new UsageError('--issue is required');
    if (o.repos.length !== 1) throw new UsageError('age takes exactly one --repo');
    if (o.only || o.dryRun) throw new UsageError('age takes only --repo, --issue and --run-id');
  }
  if (cmd === 'lint' && (o.only || o.dryRun || o.runId || o.issue !== undefined)) {
    throw new UsageError('lint takes only --repo');
  }
  if (cmd !== 'list' && cmd !== 'busy' && cmd !== 'sweep' && cmd !== 'family' && cmd !== 'builds-on' && cmd !== 'lint' && !o.runId) throw new UsageError('--run-id is required');
  if (cmd === 'release') {
    if (o.issue === undefined) throw new UsageError('--issue is required');
    if (o.repos.length !== 1) throw new UsageError('release takes exactly one --repo');
    if (o.only || o.dryRun) throw new UsageError('release takes no --only or --dry-run');
  }
  if (cmd === 'busy' && (o.only || o.dryRun || o.runId || o.issue !== undefined)) {
    throw new UsageError('busy takes only --repo');
  }
  if (cmd === 'list' && (o.only || o.dryRun || o.runId || o.issue !== undefined)) {
    throw new UsageError('list takes only --repo');
  }
  if (cmd === 'claim') {
    if (o.issue !== undefined) {
      if (o.only) throw new UsageError('claim takes --issue or --only, not both');
      if (o.repos.length !== 1) throw new UsageError('claim --issue takes exactly one --repo');
      o.only = { repo: o.repos[0], issue: o.issue };
    }
    if (o.only && !o.repos.includes(o.only.repo)) throw new UsageError('--only repo must also be passed as --repo');
  }
  return o;
}

export async function main(argv, d = makeDeps()) {
  const o = parseArgs(argv);
  if (o.cmd === 'list') return cmdList(d, o);
  if (o.cmd === 'busy') return await cmdBusy(d, o);
  if (o.cmd === 'family') return cmdFamily(d, { repo: o.repos[0], issue: o.issue });
  if (o.cmd === 'builds-on') return cmdBuildsOn(d, { repo: o.repos[0], issue: o.issue });
  if (o.cmd === 'lint') return cmdLint(d, o);
  if (o.cmd === 'age') return cmdAge(d, { repo: o.repos[0], issue: o.issue, runId: o.runId });
  if (o.cmd === 'sweep') return await cmdSweep(d, o);
  if (o.cmd === 'claim') return await cmdClaim(d, o);
  return await cmdRelease(d, { repo: o.repos[0], issue: o.issue, runId: o.runId });
}

// Runs one command line. Returns the exit code: 0 on success, 1 on an unexpected error or when
// `lint` found a problem (the command decides, not the shape of the result), 2 on bad usage.
export async function cli(argv, d, io) {
  try {
    const out = await main(argv, d);
    io.stdout(JSON.stringify(out));
    if (out?.status === 'stop_comment_missing') {
      io.stderr(out.message);
      return 1;
    }
    return argv[0] === 'lint' && Array.isArray(out) && out.length ? 1 : 0;
  } catch (e) {
    if (e instanceof UsageError) {
      io.stderr(`usage error: ${e.message}`);
      return 2;
    }
    io.stderr(`pick-up failed: ${e?.stderr || e?.message || e}`);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const code = await cli(process.argv.slice(2), makeDeps(), {
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  });
  if (code !== 0) process.exit(code);
}
