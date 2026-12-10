// Run-cost script for the factory: estimate a run's API spend from its session transcripts.
//
// Usage:
//   node run-cost.mjs next [--session <id>] [--state-dir <dir>]
//
// `next` prices every assistant call in the session's transcript and its subagent transcripts,
// prints the spend since the previous `next` of the same session, and records the new total.
// The session id defaults to CLAUDE_CODE_SESSION_ID. Transcripts live in
// ~/.claude/projects/*/<id>.jsonl and ~/.claude/projects/*/<id>/subagents/**/*.jsonl.
// Lines in <id>.jsonl copied from another session (a fork or resume) are skipped.
// State lives in <state dir>/<id>.json (default ~/.factory/cost/), one `reported_usd` number.
//
// One JSON line on stdout: { session_id, cost_usd, total_usd, calls, unpriced, files }.
// `cost_usd` is null when the figure cannot be trusted (see `reason` or `unpriced`).
// Exit 0 for every normal outcome, 2 on bad usage.
import {
  existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const PRICES_CHECKED = '2026-11-28';

// USD per million tokens. Source: the published Anthropic price table, cross-checked on
// PRICES_CHECKED against the desktop app's `additionalModelCostsCache` in ~/.claude.json.
// Keys are model ids without a trailing -YYYYMMDD. `fast` replaces the rates for calls with
// usage.speed "fast"; `long` replaces them when a call's prompt tokens (input, cache read and
// cache writes) exceed `long.above`. Web search is USD per request, the same for every model.
export const WEB_SEARCH_USD = 0.01;
const rates = (input, output, write5m, write1h, read) => ({ input, output, write5m, write1h, read });
const OPUS_4 = rates(5, 25, 6.25, 10, 0.5);
export const PRICES = {
  'claude-fable-5': rates(10, 50, 12.5, 20, 1),
  'claude-fable-5-1': rates(10, 50, 12.5, 20, 0.25),
  'claude-fable-5-2': { ...rates(8, 40, 10, 16, 0.2), fast: rates(16, 80, 20, 32, 0.4) },
  'claude-opus-4-5': OPUS_4,
  'claude-opus-4-6': OPUS_4,
  'claude-opus-4-7': OPUS_4,
  'claude-opus-4-8': OPUS_4,
  'claude-opus-5': OPUS_4,
  'claude-opus-5-5': { ...rates(4, 20, 5, 8, 0.2), fast: rates(8, 40, 10, 16, 0.4) },
  'claude-sonnet-4-6': rates(3, 15, 3.75, 6, 0.3),
  'claude-sonnet-5': rates(2, 10, 2.5, 4, 0.2),
  'claude-sonnet-5-5': rates(2, 10, 2.5, 4, 0.1),
  'claude-haiku-4-5': rates(1, 5, 1.25, 2, 0.1),
  'claude-haiku-5-5': {
    ...rates(0.1, 0.5, 0.125, 0.2, 0.01),
    long: { above: 100000, ...rates(0.5, 2.5, 0.625, 1, 0.05) },
  },
};

export class UsageError extends Error {}

export function priceKey(model) {
  return String(model ?? '').replace(/-\d{8}$/, '');
}

// A priced call: one deduped assistant response, or one advisor iteration inside it.
// { id, model, speed, input, output, read, write5m, write1h, searches }
function callFrom(id, model, speed, u, searches) {
  const write1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const write5m = u.cache_creation?.ephemeral_5m_input_tokens
    ?? Math.max(0, (u.cache_creation_input_tokens ?? 0) - write1h);
  return {
    id,
    model: priceKey(model),
    speed,
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    read: u.cache_read_input_tokens ?? 0,
    write5m,
    write1h,
    searches,
  };
}

export function callsFromLine(line) {
  if (line?.type !== 'assistant' || !line.message?.usage) return [];
  const { id, model, usage } = line.message;
  const speed = usage.speed === 'fast' ? 'fast' : 'standard';
  const calls = [callFrom(id, model, speed, usage, usage.server_tool_use?.web_search_requests ?? 0)];
  for (const it of usage.iterations ?? []) {
    if (it?.type === 'advisor_message') {
      calls.push(callFrom(id, it.model, 'standard', it, it.server_tool_use?.web_search_requests ?? 0));
    }
  }
  return calls;
}

export function priceCall(call) {
  const table = PRICES[call.model];
  if (!table) return null;
  const prompt = call.input + call.read + call.write5m + call.write1h;
  let r = table;
  if (call.speed === 'fast' && table.fast) r = table.fast;
  else if (table.long && prompt > table.long.above) r = table.long;
  const usd = (call.input * r.input + call.output * r.output + call.read * r.read
    + call.write5m * r.write5m + call.write1h * r.write1h) / 1e6;
  return usd + call.searches * WEB_SEARCH_USD;
}

function walkJsonl(dir, d, out = []) {
  for (const e of d.readdir(dir)) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkJsonl(p, d, out);
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

export function findTranscripts(home, sessionId, d) {
  const root = join(home, '.claude', 'projects');
  if (!d.exists(root)) return [];
  const files = [];
  for (const project of d.readdir(root)) {
    if (!project.isDirectory()) continue;
    const main = join(root, project.name, `${sessionId}.jsonl`);
    if (d.exists(main)) files.push(main);
    const subs = join(root, project.name, sessionId, 'subagents');
    if (d.exists(subs)) files.push(...walkJsonl(subs, d).sort());
  }
  return files;
}

export function estimate(files, d, sessionId) {
  const seen = new Set();
  const calls = [];
  for (const file of files) {
    const isMain = file.endsWith(`${sessionId}.jsonl`);
    for (const text of d.read(file).split('\n')) {
      if (!text.trim()) continue;
      let line;
      try { line = JSON.parse(text); } catch { continue; }
      const id = line?.message?.id;
      if (line?.type !== 'assistant' || line.message?.model === '<synthetic>') continue;
      if (isMain && typeof line.sessionId === 'string' && line.sessionId !== sessionId) continue;
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      calls.push(...callsFromLine(line));
    }
  }
  let total = 0;
  const unpriced = new Set();
  for (const c of calls) {
    const usd = priceCall(c);
    if (usd === null) unpriced.add(c.model || 'unknown');
    else total += usd;
  }
  return { total, calls: calls.length, unpriced: [...unpriced].sort() };
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command !== 'next') throw new UsageError('usage: run-cost.mjs next [--session <id>] [--state-dir <dir>]');
  const opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = { '--session': 'session', '--state-dir': 'stateDir' }[rest[i]];
    if (!key || rest[i + 1] === undefined) throw new UsageError(`bad argument: ${rest[i]}`);
    opts[key] = rest[i + 1];
  }
  return opts;
}

export function makeDeps({ home = homedir(), env = process.env } = {}) {
  return {
    home,
    env,
    exists: existsSync,
    readdir: (p) => readdirSync(p, { withFileTypes: true }),
    read: (p) => readFileSync(p, 'utf8'),
    write: (p, text) => {
      mkdirSync(join(p, '..'), { recursive: true });
      const tmp = `${p}.${randomUUID()}.tmp`;
      writeFileSync(tmp, text);
      renameSync(tmp, p);
    },
  };
}

function readReported(file, d) {
  if (!d.exists(file)) return 0;
  try {
    const n = JSON.parse(d.read(file)).reported_usd;
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch { return 0; }
}

export function main(argv, d = makeDeps()) {
  const opts = parseArgs(argv);
  const sessionId = opts.session ?? d.env.CLAUDE_CODE_SESSION_ID;
  const base = { session_id: sessionId ?? null, cost_usd: null, total_usd: null, calls: 0, unpriced: [], files: 0 };
  if (!sessionId) return { ...base, reason: 'no session id' };
  const files = findTranscripts(d.home, sessionId, d);
  if (!files.some((f) => f.endsWith(`${sessionId}.jsonl`))) {
    return { ...base, reason: 'no transcript', files: files.length };
  }
  const { total, calls, unpriced } = estimate(files, d, sessionId);
  if (unpriced.length) return { ...base, calls, unpriced, files: files.length };
  const stateFile = join(opts.stateDir ?? join(d.home, '.factory', 'cost'), `${sessionId}.json`);
  const reported = readReported(stateFile, d);
  const cost = Math.round(Math.max(0, total - reported) * 1e6) / 1e6;
  d.write(stateFile, `${JSON.stringify({ reported_usd: Math.max(total, reported) })}\n`);
  return { session_id: sessionId, cost_usd: cost, total_usd: Math.round(total * 1e6) / 1e6, calls, unpriced, files: files.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2))));
  } catch (e) {
    console.error(e.message);
    process.exit(e instanceof UsageError ? 2 : 1);
  }
}
