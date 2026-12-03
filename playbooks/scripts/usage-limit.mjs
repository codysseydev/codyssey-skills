// Detects a factory run that stopped at the Claude usage limit, by reading its session transcript.
//
// A session that hits the limit gets no further turn, so its `release` never runs. The transcript
// (`<projects dir>/<encoded cwd>/<session id>.jsonl`, one JSON record per line) then ends in an
// assistant record with `apiError: "usage_limit_reached"`. `pick-up.mjs` calls this at the next tick
// to tell a stopped run from one that is still working.
//
// The projects dir is ~/.claude/projects, or $FACTORY_CLAUDE_PROJECTS (see makeDeps in pick-up.mjs).
// Lanes run in different checkouts, so every folder directly under it is searched, top-level
// `*.jsonl` files only. A run's subagent transcripts live under `<session id>/subagents/` and are
// never read.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { encodeCwd } from './startup-load.mjs';

export const LIMIT_ERROR = 'usage_limit_reached';
export const REPORT_STAGE_TOOL = 'mcp__report-stage__report_stage';
// A transcript is older than its lock by at most this: the claim runs a few minutes into a session.
export const CLAIM_MARGIN_MS = 5 * 60 * 1000;

// ---------- pure parsing ----------

function parseLine(line) {
  if (!line) return undefined;
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

// Transcript text -> {stopped, resetsAtMs, rateLimitType, lastStage}.
// `stopped` is true when the LAST record with type "assistant" is a usage limit record. Records of
// any other type after it (task notifications, queue records) do not change that. `resetsAtMs` is
// undefined when that record carries no usable reset time. `lastStage` is the stage of the last
// report_stage tool call in the file, or undefined.
export function analyzeTranscript(text) {
  let lastAssistant;
  let lastStage;
  for (const line of String(text).split('\n')) {
    const rec = parseLine(line);
    if (!rec || rec.type !== 'assistant') continue;
    lastAssistant = rec;
    const blocks = Array.isArray(rec.message?.content) ? rec.message.content : [];
    for (const b of blocks) {
      if (b?.type === 'tool_use' && b.name === REPORT_STAGE_TOOL && typeof b.input?.stage === 'string') {
        lastStage = b.input.stage;
      }
    }
  }
  if (lastAssistant?.apiError !== LIMIT_ERROR) return { stopped: false, lastStage };
  const info = lastAssistant.apiErrorParams?.rate_limit_info ?? {};
  const resetsAtMs = Number.isFinite(info.resetsAt) ? info.resetsAt * 1000 : undefined;
  return { stopped: true, resetsAtMs, rateLimitType: info.rateLimitType, lastStage };
}

// -> {resetsAtMs, rateLimitType, lastStage} when the transcript holds the run id and ends at the
// limit with a reset time, else undefined.
export function limitStopFromTranscript(text, runId) {
  if (!runId || !String(text).includes(runId)) return undefined;
  const a = analyzeTranscript(text);
  if (!a.stopped || a.resetsAtMs === undefined) return undefined;
  return { resetsAtMs: a.resetsAtMs, rateLimitType: a.rateLimitType, lastStage: a.lastStage };
}

// ---------- boundary (filesystem) ----------

function listTranscripts(projectsDir) {
  let dirs;
  try {
    dirs = readdirSync(projectsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const folder = join(projectsDir, dir.name);
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
      const path = join(folder, e.name);
      try {
        files.push({ path, mtimeMs: statSync(path).mtimeMs });
      } catch {
        /* vanished after the listing */
      }
    }
  }
  return files;
}

// Time of the first record that has a string `timestamp`, in ms, or undefined.
export function firstTimestampMs(text) {
  for (const line of String(text).split('\n')) {
    const rec = parseLine(line);
    if (typeof rec?.timestamp === 'string') {
      const t = Date.parse(rec.timestamp);
      return Number.isNaN(t) ? undefined : t;
    }
  }
  return undefined;
}

// Finds the run's transcript: a top-level *.jsonl with mtime >= claimedAtMs - marginMs whose text
// holds the run id and whose first record is not later than the claim (the claiming session exists
// before its claim, so a session that started later and merely mentions the id is not the run).
// Among those, the run's is the one that started last. Returns
// {transcript, resetsAtMs, rateLimitType, lastStage} when that one transcript ends at the usage
// limit, else undefined (no transcript, or a run that is still going).
//
// With sessionId and cwd (a claim that pinned its session, as the Run now dispatcher does) it reads
// exactly <projectsDir>/<encoded cwd>/<sessionId>.jsonl and skips the search, because that session
// starts after the claim and the search would not accept it.
export function findLimitStop({ projectsDir, runId, claimedAtMs, marginMs = CLAIM_MARGIN_MS, sessionId, cwd }) {
  if (sessionId && cwd) {
    if (!projectsDir) return undefined;
    const path = join(projectsDir, encodeCwd(cwd), `${sessionId}.jsonl`);
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      return undefined;
    }
    const a = analyzeTranscript(text);
    if (!a.stopped || a.resetsAtMs === undefined) return undefined;
    return { transcript: path, resetsAtMs: a.resetsAtMs, rateLimitType: a.rateLimitType, lastStage: a.lastStage };
  }
  if (!projectsDir || !runId || Number.isNaN(claimedAtMs)) return undefined;
  const files = listTranscripts(projectsDir).filter((f) => f.mtimeMs >= claimedAtMs - marginMs);
  let best;
  for (const f of files) {
    let text;
    try {
      text = readFileSync(f.path, 'utf8');
    } catch {
      continue;
    }
    if (!text.includes(runId)) continue;
    const startedAt = firstTimestampMs(text);
    if (startedAt === undefined || startedAt > claimedAtMs) continue;
    if (!best || startedAt > best.startedAt || (startedAt === best.startedAt && f.path < best.path)) {
      best = { path: f.path, startedAt, text };
    }
  }
  if (!best) return undefined;
  const a = analyzeTranscript(best.text);
  if (!a.stopped || a.resetsAtMs === undefined) return undefined;
  return { transcript: best.path, resetsAtMs: a.resetsAtMs, rateLimitType: a.rateLimitType, lastStage: a.lastStage };
}
