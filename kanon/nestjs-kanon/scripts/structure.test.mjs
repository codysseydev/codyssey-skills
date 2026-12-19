// Checks the skeleton of nestjs-kanon: SKILL.md sections, both clash tables, the six stubs and the index.
// Set NESTJS_KANON_ROOT to a copy of the nestjs-kanon folder to run the checks against that copy.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const packRoot = process.env.NESTJS_KANON_ROOT
  ? path.resolve(process.env.NESTJS_KANON_ROOT)
  : path.resolve(here, '..');
const refsDir = path.join(packRoot, 'references');
const kanonDir = path.join(repoRoot, 'kanon');

// Same shape as RULE_LINE in kanon/kanon-pr-audit/scripts/findings.mjs (not exported there).
const RULE_LINE = /^(?:- |\d+\. )`([A-Z]+-[0-9]{3})`/;
const EM_DASH = '\u2014';
const VAULT = ['vau', 'lt:'].join('');

const STUBS = [
  { file: 'nestjs-modules.md', family: 'nestjs-modules', prefix: 'NESTMOD' },
  { file: 'nestjs-handlers.md', family: 'nestjs-handlers', prefix: 'NESTHAND' },
  { file: 'nestjs-http.md', family: 'nestjs-http', prefix: 'NESTHTTP' },
  { file: 'nestjs-persistence.md', family: 'nestjs-persistence', prefix: 'NESTPERS' },
  { file: 'nestjs-testing.md', family: 'nestjs-testing', prefix: 'NESTTEST' },
  { file: 'nestjs-tooling.md', family: 'nestjs-tooling', prefix: 'NESTTOOL' },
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

// The text of a "## <heading>" section, up to the next "## " heading.
function section(text, heading) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === `## ${heading}`);
  if (start < 0) return null;
  const out = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^## /.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join('\n');
}

// Rows of the first table in a block of text, as arrays of cells, header and separator dropped.
function tableRows(block) {
  return block.split('\n').filter((l) => l.startsWith('|')).map(cells).slice(2);
}

// The table whose header row has a cell called "prefix": returns { header, rows }.
function prefixTable(text) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].startsWith('|')) continue;
    const header = cells(lines[i]).map((c) => c.toLowerCase());
    if (!header.includes('prefix')) continue;
    const rows = [];
    for (let j = i + 2; j < lines.length && lines[j].startsWith('|'); j += 1) rows.push(cells(lines[j]));
    return { header, rows };
  }
  return null;
}

function packPrefixes(relIndex) {
  const t = prefixTable(read(path.join(kanonDir, relIndex)));
  assert.ok(t, `${relIndex}: no prefix table`);
  const col = t.header.indexOf('prefix');
  const famCol = t.header.indexOf('family');
  return {
    prefixes: t.rows.map((r) => stripTicks(r[col])),
    families: famCol >= 0 ? t.rows.map((r) => stripTicks(r[famCol])) : [],
  };
}

const skill = read(path.join(packRoot, 'SKILL.md'));
const index = read(path.join(refsDir, 'index.md'));

describe('SKILL.md', () => {
  test('frontmatter name is nestjs-kanon', () => {
    assert.match(skill, /^---\nname: nestjs-kanon\n/);
  });

  test('has the required headings', () => {
    for (const h of [
      'Normative language', 'The pillars', 'Fixed stack', 'Detection', 'Upstream skills',
      'Clash list, upstream', 'Clash list, pack-internal',
    ]) {
      assert.ok(section(skill, h) !== null, `missing heading: ## ${h}`);
    }
  });

  test('the upstream section names the checked commit and the pillars name the bounded context', () => {
    assert.ok(section(skill, 'Upstream skills').includes('530e2fcc'));
    assert.ok(section(skill, 'The pillars').includes('bounded context'));
  });
});

describe('clash lists', () => {
  const upstream = tableRows(section(skill, 'Clash list, upstream') ?? '');

  test('the upstream table has exactly the items 8, 12, 23, 26, 33, 40', () => {
    assert.deepEqual(upstream.map((r) => r[0]), ['8', '12', '23', '26', '33', '40']);
  });

  test('statuses carry the owner decision dates', () => {
    const status = Object.fromEntries(upstream.map((r) => [r[0], r[2]]));
    assert.equal(status['12'], 'overridden (owner decision 2026-12-09)');
    assert.equal(status['40'], 'overridden (owner decision 2026-12-09)');
    for (const n of ['8', '23', '26']) assert.equal(status[n], 'overridden (owner decision 2026-12-19)');
    assert.equal(status['33'], 'dropped (owner decision 2026-12-19)');
    assert.ok(!/candidate/i.test(upstream.map((r) => r.join(' ')).join('\n')), 'a row still says candidate');
  });

  test('the pack-internal table names import type and erasableSyntaxOnly', () => {
    const rows = tableRows(section(skill, 'Clash list, pack-internal') ?? '');
    assert.ok(rows.some((r) => r[0].includes('import type')), 'no import type row');
    assert.ok(rows.some((r) => r[0].includes('erasableSyntaxOnly')), 'no erasableSyntaxOnly row');
  });
});

describe('reference stubs', () => {
  for (const s of STUBS) {
    test(`${s.file} exists, has paths frontmatter and no rule-shaped line`, () => {
      const p = path.join(refsDir, s.file);
      assert.ok(existsSync(p), `${s.file} is missing`);
      const text = read(p);
      assert.ok(text.startsWith('---\n'), `${s.file}: no frontmatter`);
      const fm = text.split('\n---\n')[0];
      assert.ok(/^paths:/m.test(fm), `${s.file}: frontmatter has no paths:`);
      const acceptance = /^- `[A-Z]+-[0-9]{3}`/;
      assert.ok(!text.split('\n').some((l) => acceptance.test(l)), `${s.file}: a line starts with a rule id`);
    });
  }

  test('no .md under the skill has a line findings.mjs would register as a rule', () => {
    for (const p of walk(packRoot).filter((f) => f.endsWith('.md'))) {
      const bad = read(p).split('\n').filter((l) => RULE_LINE.test(l));
      assert.deepEqual(bad, [], `${path.relative(packRoot, p)}: rule-shaped lines`);
    }
  });
});

describe('references/index.md', () => {
  const table = prefixTable(index);

  test('the prefix table has six rows with unique uppercase prefixes', () => {
    assert.ok(table, 'no prefix table');
    const col = table.header.indexOf('prefix');
    const prefixes = table.rows.map((r) => stripTicks(r[col]));
    assert.equal(prefixes.length, 6);
    for (const p of prefixes) assert.match(p, /^[A-Z]+$/);
    assert.equal(new Set(prefixes).size, 6);
    assert.deepEqual(prefixes, STUBS.map((s) => s.prefix));
    assert.deepEqual(table.rows.map((r) => stripTicks(r[0])), STUBS.map((s) => s.file));
    assert.deepEqual(table.rows.map((r) => stripTicks(r[table.header.indexOf('family')])), STUBS.map((s) => s.family));
  });

  test('no prefix or family collides with the catalog, nextjs-kanon, typescript-kanon or node-kanon', () => {
    const fam = JSON.parse(read(path.join(kanonDir, 'catalog', 'families.json')));
    const others = {
      prefixes: new Set(fam.map((f) => f.prefix)),
      families: new Set(fam.map((f) => f.family)),
    };
    for (const rel of [
      'nextjs-kanon/references/index.md',
      'typescript-kanon/references/index.md',
      'node-kanon/references/index.md',
    ]) {
      const got = packPrefixes(rel);
      got.prefixes.forEach((p) => others.prefixes.add(p));
      got.families.forEach((f) => others.families.add(f));
    }
    assert.ok(others.prefixes.size >= 20, 'the other packs gave too few prefixes, a table parse failed');
    for (const s of STUBS) {
      assert.ok(!others.prefixes.has(s.prefix), `prefix ${s.prefix} collides`);
      assert.ok(!others.families.has(s.family), `family ${s.family} collides`);
    }
  });

  test('the id map has one section per stub, each with an empty table', () => {
    const map = section(index, 'Id map') ?? '';
    const parts = map.split(/^### /m).slice(1);
    assert.deepEqual(parts.map((p) => stripTicks(p.split('\n')[0])), STUBS.map((s) => s.file));
    for (const p of parts) {
      const rows = p.split('\n').filter((l) => l.startsWith('|'));
      assert.equal(rows.length, 2, `${p.split('\n')[0]}: table is not empty`);
      assert.deepEqual(cells(rows[0]), ['id', 'title', 'From']);
    }
  });
});

describe('hygiene', () => {
  test('no em dash and no vault reference in any file of the folder', () => {
    for (const p of walk(packRoot)) {
      const text = read(p);
      assert.ok(!text.includes(EM_DASH), `${path.relative(packRoot, p)}: contains an em dash`);
      assert.ok(!text.includes(VAULT), `${path.relative(packRoot, p)}: contains a vault reference`);
    }
  });
});

describe('placeholders and item 26', () => {
  test('SKILL.md has no HTML comment placeholder', () => {
    assert.ok(!skill.includes('<!--'), 'SKILL.md still has a placeholder');
  });

  test('the item 26 row names TYPES-017 and NESTTEST', () => {
    const row = tableRows(section(skill, 'Clash list, upstream') ?? '').find((r) => r[0] === '26');
    assert.ok(row, 'no item 26 row');
    assert.ok(row[3].includes('TYPES-017'), 'row 26 does not name TYPES-017');
    assert.ok(row[3].includes('NESTTEST'), 'row 26 does not name NESTTEST');
  });
});
