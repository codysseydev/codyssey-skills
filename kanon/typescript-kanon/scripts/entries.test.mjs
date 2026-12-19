// Checks that the four ts-*.md files and the extraction map in references/index.md agree.
// Set TS_KANON_ROOT to a copy of the typescript-kanon folder to run the checks against that copy.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const layerRoot = process.env.TS_KANON_ROOT
  ? path.resolve(process.env.TS_KANON_ROOT)
  : path.resolve(here, '..');
const refsDir = path.join(layerRoot, 'references');
const corePath = path.join(repoRoot, 'kanon', 'core-kanon', 'references', 'core.md');

// Same shape as RULE_LINE in kanon/kanon-pr-audit/scripts/findings.mjs:26 (not exported there).
const RULE_LINE = /^(?:- |\d+\. )`([A-Z]+-[0-9]{3})`/;
const ID_TOKEN = /[A-Z]+-[0-9]{3}/g;
const LABELS = ['Why', 'Example', 'Check', 'Source', 'From'];
const KEYWORD_END = /\*\*(MUST|MUST NOT|SHOULD|SHOULD NOT|MAY)\*\*\.$/;
const NEXT_TERMS = /next\.js|next build|react|tanstack|storybook|vite-plus|vp (check|config|staged|test)/i;
const EM_DASH = '\u2014';
const VAULT = ['vau', 'lt:'].join('');

const FILES = [
  { file: 'ts-types.md', prefix: 'TS', count: 13 },
  { file: 'ts-tests.md', prefix: 'TSTEST', count: 7 },
  { file: 'ts-tooling.md', prefix: 'TSTOOL', count: 12 },
  { file: 'ts-design.md', prefix: 'TSDESIGN', count: 11 },
];

const read = (p) => readFileSync(p, 'utf8');
const stripTicks = (s) => s.replace(/`/g, '').trim();
const cells = (line) => line.split('|').slice(1, -1).map((c) => c.trim());

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

// ---- map parsing ----
function parseMap(text) {
  const lines = text.split('\n');
  const mainRows = [];
  const sub = {};
  let section = null;
  let current = null;
  for (const line of lines) {
    if (/^###? /.test(line) || /^## /.test(line)) {
      section = line.replace(/^#+\s*/, '');
      current = null;
    }
    const sh = line.match(/^#### `(ts-[a-z]+\.md)` \(`([A-Z]+)`\), (\d+) ids/);
    if (sh) {
      current = sh[1];
      sub[current] = { prefix: sh[2], count: Number(sh[3]), rows: [] };
      continue;
    }
    if (!line.startsWith('|')) continue;
    const c = cells(line);
    if (section === 'Extraction map' && /^[A-Z]+-\d{3}$/.test(c[0]) && c.length === 6) {
      mainRows.push({ source: c[0], bucket: c[1], scope: c[2], target: stripTicks(c[3]), targetId: stripTicks(c[5]) });
    } else if (current && /^`[A-Z]+-\d{3}`$/.test(c[0])) {
      sub[current].rows.push({ id: stripTicks(c[0]), source: stripTicks(c[1]) });
    }
  }
  return { mainRows, sub };
}

const map = parseMap(read(path.join(refsDir, 'index.md')));
const layerIds = new Set();
for (const f of FILES) for (const r of map.sub[f.file]?.rows ?? []) layerIds.add(r.id);
const nonLayer = new Set(
  map.mainRows.filter((r) => !/^ts-[a-z]+\.md$/.test(r.target)).map((r) => r.source),
);

function coreIds() {
  const ids = new Set();
  for (const line of read(corePath).split('\n')) {
    const m = line.match(RULE_LINE);
    if (m) ids.add(m[1]);
  }
  return ids;
}

// ---- entry parsing ----
function parseEntries(text) {
  const lines = text.split('\n');
  const entries = [];
  let inFence = false;
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*```/.test(line);
    if (!inFence && !fence) {
      const m = line.match(RULE_LINE);
      if (m) {
        cur = { id: m[1], ruleLine: line, body: [] };
        entries.push(cur);
        continue;
      }
      if (/^#/.test(line) || /^\S/.test(line)) cur = null;
    }
    if (fence) inFence = !inFence;
    if (cur) cur.body.push(line);
  }
  for (const e of entries) e.subs = parseSubs(e.body);
  return entries;
}

function parseSubs(body) {
  const subs = [];
  let inFence = false;
  for (const line of body) {
    const fence = /^\s*```/.test(line);
    if (!inFence && !fence && /^  - /.test(line)) {
      const rest = line.slice(4);
      const idx = rest.indexOf(': ');
      const head = idx === -1 ? '' : rest.slice(0, idx);
      const label = LABELS.includes(head) ? head : 'detail';
      subs.push({ label, value: label === 'detail' ? rest : rest.slice(idx + 2), lines: [line] });
    } else if (subs.length) {
      subs[subs.length - 1].lines.push(line);
    }
    if (fence) inFence = !inFence;
  }
  return subs;
}

// ---- map-level tests ----
describe('extraction map', () => {
  test('index.md main table has 72 rows', () => {
    assert.equal(map.mainRows.length, 72, `index.md: expected 72 rows in the Extraction map table, got ${map.mainRows.length}`);
  });

  for (const f of FILES) {
    test(`index.md sub-table for ${f.file} has ${f.count} ids and the heading prefix ${f.prefix}`, () => {
      const t = map.sub[f.file];
      assert.ok(t, `index.md: no "Target ids" sub-table heading for ${f.file}`);
      assert.equal(t.prefix, f.prefix, `index.md: ${f.file} heading prefix`);
      assert.equal(t.count, f.count, `index.md: ${f.file} heading count`);
      assert.equal(t.rows.length, f.count, `index.md: ${f.file} sub-table has ${t.rows.length} rows, heading says ${f.count}`);
    });

    test(`index.md main table agrees with the ${f.file} sub-table`, () => {
      const t = map.sub[f.file];
      const main = map.mainRows.filter((r) => r.target === f.file);
      assert.equal(main.length, f.count, `index.md: main table has ${main.length} rows targeting ${f.file}, expected ${f.count}`);
      const mainPairs = main.map((r) => `${r.targetId}<-${r.source}`);
      const subPairs = t.rows.map((r) => `${r.id}<-${r.source}`);
      assert.deepEqual([...mainPairs].sort(), [...subPairs].sort(), `index.md: main table and ${f.file} sub-table disagree on target id or source id`);
    });
  }

  test('index.md maps 43 rows to the layer files', () => {
    const n = map.mainRows.filter((r) => /^ts-[a-z]+\.md$/.test(r.target)).length;
    assert.equal(n, 43, `index.md: expected 43 rows targeting ts-*.md, got ${n}`);
    assert.equal(layerIds.size, 43, `index.md: expected 43 distinct layer ids, got ${layerIds.size}`);
  });

  test('index.md non-layer rows (core or stays) are 29', () => {
    assert.equal(nonLayer.size, 29, `index.md: expected 29 non-layer source ids, got ${nonLayer.size}`);
  });
});

// ---- per-file tests ----
for (const f of FILES) {
  describe(f.file, () => {
    const filePath = path.join(refsDir, f.file);
    const text = read(filePath);
    const entries = parseEntries(text);
    const expected = map.sub[f.file]?.rows ?? [];

    test('entry ids equal the map ids in order, with the file prefix (1)', () => {
      assert.deepEqual(
        entries.map((e) => e.id),
        expected.map((r) => r.id),
        `${f.file}: entry ids must equal the map ids ${expected[0]?.id}..${expected.at(-1)?.id} in order, no gaps, extras or duplicates`,
      );
      for (const e of entries) {
        assert.ok(e.id.startsWith(`${f.prefix}-`), `${f.file}: ${e.id} must have prefix ${f.prefix}-`);
      }
    });

    test('rule line has a bold title and ends with a keyword (2)', () => {
      for (const e of entries) {
        assert.ok(
          e.ruleLine.includes(`\`${e.id}\` **`) && /`[A-Z]+-[0-9]{3}` \*\*[^*]+\*\*/.test(e.ruleLine),
          `${f.file}: ${e.id} rule line needs a bold title right after the id`,
        );
        assert.ok(KEYWORD_END.test(e.ruleLine), `${f.file}: ${e.id} rule line must end with **MUST**. **MUST NOT**. **SHOULD**. **SHOULD NOT**. or **MAY**.`);
      }
    });

    test('sub-bullets run Why, Example, Check, Source, From (3)', () => {
      for (const e of entries) {
        const labels = e.subs.map((s) => s.label);
        const order = { detail: 0, Why: 1, Example: 2, Check: 3, Source: 4, From: 5 };
        const count = (l) => labels.filter((x) => x === l).length;
        assert.equal(count('Why'), 1, `${f.file}: ${e.id} needs exactly one Why: (found ${count('Why')})`);
        assert.equal(count('From'), 1, `${f.file}: ${e.id} needs exactly one From: (found ${count('From')})`);
        assert.ok(count('Example') <= 1, `${f.file}: ${e.id} has more than one Example:`);
        assert.ok(count('Check') <= 1, `${f.file}: ${e.id} has more than one Check:`);
        assert.equal(labels.at(-1), 'From', `${f.file}: ${e.id} must end with From: and have nothing after it`);
        for (let i = 1; i < labels.length; i++) {
          assert.ok(
            order[labels[i - 1]] <= order[labels[i]],
            `${f.file}: ${e.id} sub-bullet ${labels[i]}: comes after ${labels[i - 1]}:, expected order detail*, Why, Example, Check, Source*, From`,
          );
        }
        const firstWhy = labels.indexOf('Why');
        assert.ok(labels.slice(0, Math.max(firstWhy, 0)).every((l) => l === 'detail'), `${f.file}: ${e.id} only detail bullets may come before Why:`);
      }
    });

    test('From: equals the map source id (4)', () => {
      const bySubId = new Map(expected.map((r) => [r.id, r.source]));
      for (const e of entries) {
        const from = e.subs.find((s) => s.label === 'From');
        assert.ok(from, `${f.file}: ${e.id} has no From:`);
        assert.equal(from.value.trim(), bySubId.get(e.id), `${f.file}: ${e.id} From: must be ${bySubId.get(e.id)}`);
      }
    });

    test('Example: holds a ts fenced block (5)', () => {
      for (const e of entries) {
        for (const s of e.subs.filter((x) => x.label === 'Example')) {
          assert.ok(
            s.lines.some((l) => /^\s*```ts\s*$/.test(l)),
            `${f.file}: ${e.id} Example: needs a fenced block opened with \`\`\`ts`,
          );
        }
      }
    });

    test('Source: lines end with a URL (6)', () => {
      for (const e of entries) {
        for (const s of e.subs.filter((x) => x.label === 'Source')) {
          assert.match(s.lines[0], /^ {2}- Source: .+ https?:\/\/\S+$/, `${f.file}: ${e.id} Source: must be "<title> <url>"`);
        }
      }
    });

    test('every id token is a layer id or a core id (7)', () => {
      const core = coreIds();
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (/^\s*- From: /.test(lines[i])) continue;
        for (const tok of lines[i].match(ID_TOKEN) ?? []) {
          assert.ok(layerIds.has(tok) || core.has(tok), `${f.file}:${i + 1}: ${tok} is neither a layer id nor a core.md id`);
        }
      }
    });

    test('no entry id is a non-layer source id (8)', () => {
      for (const e of entries) {
        assert.ok(!nonLayer.has(e.id), `${f.file}: ${e.id} is a source id that goes to core.md or stays in nextjs-kanon`);
      }
    });

    test('no Next.js terms (10)', () => {
      const lines = text.split('\n');
      lines.forEach((l, i) => {
        assert.ok(!NEXT_TERMS.test(l), `${f.file}:${i + 1}: contains a Next.js term: ${l.trim().slice(0, 80)}`);
      });
    });
  });
}

// ---- folder tests ----
describe('typescript-kanon folder', () => {
  test('no bold-id entry under references/ (9)', () => {
    for (const p of walk(refsDir)) {
      read(p).split('\n').forEach((l, i) => {
        assert.ok(!/^- \*\*[A-Z]+-[0-9]{3}/.test(l), `${path.relative(layerRoot, p)}:${i + 1}: bold-id entry, use \`ID\` **Title**`);
      });
    }
  });

  test('no em dash in any file (11)', () => {
    for (const p of walk(layerRoot)) {
      assert.ok(!read(p).includes(EM_DASH), `${path.relative(layerRoot, p)}: contains an em dash (U+2014)`);
    }
  });

  test('no vault reference in any file (12)', () => {
    for (const p of walk(layerRoot)) {
      assert.ok(!read(p).includes(VAULT), `${path.relative(layerRoot, p)}: contains a vault reference`);
    }
  });
});
