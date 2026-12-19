// Finds text copied from an upstream file into the pack files.
// Usage: node kanon/nestjs-kanon/scripts/copy-check.mjs [path-to-structure.md]
// With no path, it fetches the upstream structure.md at commit 530e2fcc with `gh api`. The file is not stored.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN_SENTENCE_WORDS = 16; // "more than 15 words"
const RUN_WORDS = 16;

// Lower case; every run of characters that is not a letter, digit or apostrophe becomes one space.
const normalize = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
const words = (s) => normalize(s).split(' ').filter(Boolean);

function sentences(text) {
  return text
    .split(/(?<=[.!?:;])\s+|\n+/)
    .map(normalize)
    .filter((s) => s.split(' ').length >= MIN_SENTENCE_WORDS);
}

// upstreamText: string. files: [{ path, text }]. Returns [{ kind: 'sentence' | 'run', path, text }].
export function findCopies(upstreamText, files) {
  const hits = [];
  const upSentences = sentences(upstreamText);
  const upWords = words(upstreamText);
  const upRuns = new Set();
  for (let i = 0; i + RUN_WORDS <= upWords.length; i += 1) upRuns.add(upWords.slice(i, i + RUN_WORDS).join(' '));
  for (const f of files) {
    const body = normalize(f.text);
    for (const s of upSentences) {
      if (body.includes(s)) hits.push({ kind: 'sentence', path: f.path, text: s });
    }
    const w = words(f.text);
    for (let i = 0; i + RUN_WORDS <= w.length; i += 1) {
      const run = w.slice(i, i + RUN_WORDS).join(' ');
      if (upRuns.has(run)) hits.push({ kind: 'run', path: f.path, text: run });
    }
  }
  return hits;
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.md')) out.push(p);
  }
  return out;
}

function main() {
  const packRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const arg = process.argv[2];
  const upstream = arg
    ? readFileSync(arg, 'utf8')
    : execFileSync('gh', [
      'api', '-H', 'Accept: application/vnd.github.raw',
      'repos/nestjs/agent-skills/contents/plugins/nestjs/skills/nestjs-feature/references/structure.md?ref=530e2fcc',
    ], { encoding: 'utf8' });
  const files = walk(packRoot).map((p) => ({ path: path.relative(packRoot, p), text: readFileSync(p, 'utf8') }));
  const hits = findCopies(upstream, files);
  if (hits.length === 0) {
    console.log('no shared sentence or 16-word run');
    return;
  }
  for (const h of hits) console.log(`${h.kind}: ${h.path}: ${h.text}`);
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
