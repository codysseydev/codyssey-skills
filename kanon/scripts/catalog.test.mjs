import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { duplicateKeys, render, renderView } = await import('./catalog.mjs');
const repoRoot = path.resolve(here, '..', '..');
const script = path.join(here, 'catalog.mjs');
const fixtures = path.join(here, 'fixtures');
// No background git maintenance in the test repositories, see tests/gitconfig.
const gitconfig = path.join(here, '..', '..', 'tests', 'gitconfig');
const ORCH_REF = 'kanon/laravel-kanon/references/orchestration-di.md';
const ORCH_JSON = 'kanon/catalog/orchestration-di.json';
const DETECT = 'kanon/kanon-codebase-audit/references/detect.json';

const read = (root, rel) => readFileSync(path.join(root, rel), 'utf8');
const readJson = (root, rel) => JSON.parse(read(root, rel));
const writeJson = (root, rel, data) =>
  writeFileSync(path.join(root, rel), JSON.stringify(data, null, 2) + '\n');
const collapse = (text) => text.replace(/\s+/g, ' ').trim();
const stripIds = (text) => text.replace(/`[A-Z]+-\d{3}` /g, '');
// The generated header comment and the blank line after it; the *.base.md fixtures predate the header.
// A family with `paths` has its frontmatter before the header, so the header is found anywhere.
const stripHeader = (text) => text.replace(/<!-- Generated from [^\n]*-->\n\n/, '');
// The hand-written Next.js files wrote `**TOOLING-001. Title.**` and `**MUST.**`; the catalog writes
// `` `TOOLING-001` **Title.** `` and `**MUST**.`. Nothing else changes in the words.
const normalizeBase = (text) =>
  text
    .replace(/\*\*([A-Z]+-\d{3})\. /g, '**')
    .replace(/\*\*(MUST NOT|MUST|SHOULD NOT|SHOULD|MAY)\.\*\*/g, '**$1**.')
    // ACCESS-011 had one combined bold span; the catalog writes three bold keywords (punctuation only).
    .replace(
      "**SHOULD; MUST NOT for `'unsafe-eval'` in the enforced policy; MUST for the other two guarded parts.**",
      "**SHOULD**; **MUST NOT** for `'unsafe-eval'` in the enforced policy; **MUST** for the other two guarded parts."
    );
const headerFor = (family) =>
  `<!-- Generated from kanon/catalog/${family}.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->`;

// A copy of the repo's catalog and the reference of every family that has a catalog file or a scope view, in a temp root.
// `check` compares each family's reference, so a root that lacks one fails with a problem the test did not cause.
function makeRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-catalog-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(path.join(repoRoot, 'kanon', 'catalog'), path.join(root, 'kanon', 'catalog'), {
    recursive: true,
  });
  const rows = JSON.parse(readFileSync(path.join(repoRoot, 'kanon', 'catalog', 'families.json'), 'utf8'));
  for (const row of rows) {
    if (row.shared) continue;
    if (row.view === undefined && !existsSync(path.join(repoRoot, 'kanon', 'catalog', `${row.family}.json`))) continue;
    mkdirSync(path.join(root, path.dirname(row.reference)), { recursive: true });
    cpSync(path.join(repoRoot, row.reference), path.join(root, row.reference));
  }
  if (existsSync(path.join(repoRoot, DETECT))) {
    mkdirSync(path.dirname(path.join(root, DETECT)), { recursive: true });
    cpSync(path.join(repoRoot, DETECT), path.join(root, DETECT));
  }
  return root;
}

function run(root, ...args) {
  const r = spawnSync(process.execPath, [script, ...args, '--root', root], { encoding: 'utf8' });
  const out = r.stdout + r.stderr;
  return { status: r.status, out, lines: out.split('\n').filter(Boolean) };
}

// Where an entry sits in a catalog object: sections[s].entries[e].
function find(cat, id) {
  for (const [s, sec] of cat.sections.entries()) {
    for (const [e, entry] of sec.entries.entries()) {
      if (entry.id === id) return { s, e, entry, sec };
    }
  }
  throw new Error(`no entry ${id}`);
}

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' },
  });
}

// A temp git repo whose local config does not depend on the machine's global config.
function makeRepo(t) {
  const dir = makeRoot(t);
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 'Catalog Test');
  git(dir, 'config', 'user.email', 'catalog-test@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.hooksPath', '/dev/null');
  return dir;
}

function commit(dir, message) {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD').trim();
}

// A one-entry catalog for a second family; `id` lets a test reuse another family's ID.
const httpApiCatalog = (id = 'HTTP-001') => ({
  family: 'http-api',
  title: 'HTTP',
  intro: [],
  sections: [
    {
      heading: 'Routes',
      intro: [],
      list: 'bullet',
      entries: [
        {
          id,
          family: 'http-api',
          scope: 'laravel',
          keyword: 'MUST',
          rule: 'Routes **MUST** be named.',
          status: 'active',
        },
      ],
    },
  ],
});

test('repo catalog passes check', () => {
  const r = run(repoRoot, 'check');
  assert.equal(r.status, 0, r.out);
});

test('repo catalog passes check --base origin/main', (t) => {
  try {
    execFileSync('git', ['-C', repoRoot, 'rev-parse', '--verify', '--quiet', 'origin/main^{commit}'], {
      stdio: 'ignore',
    });
  } catch {
    t.skip('origin/main is not in this clone; the recipe gate still needs it');
    return;
  }
  const r = run(repoRoot, 'check', '--base', 'origin/main');
  assert.equal(r.status, 0, r.out);
});

test('entry with no keyword fails and names the file, the entry and its ID', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  const { s, e, entry } = find(cat, 'ORCH-005');
  delete entry.keyword;
  writeJson(root, ORCH_JSON, cat);
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.equal(r.lines.length, 1, r.out);
  assert.ok(r.lines[0].includes(ORCH_JSON), r.out);
  assert.ok(r.lines[0].includes(`sections[${s}].entries[${e}]`), r.out);
  assert.ok(r.lines[0].includes('(ORCH-005)'), r.out);
  assert.ok(r.lines[0].includes('"keyword"'), r.out);
});

test('a key repeated in one object fails check and names the file, the key and the line', (t) => {
  const root = makeRoot(t);
  const lines = read(root, ORCH_JSON).split('\n');
  const at = lines.findIndex((l) => l.trim() === '"status": "active"');
  lines.splice(at + 1, 0, lines[at]); // the repeat is line at + 2 (1-based)
  lines[at] += ','; // the original was the last property of its entry, so the copy keeps the JSON valid
  writeFileSync(path.join(root, ORCH_JSON), lines.join('\n'));
  const r = run(root, 'check');
  assert.equal(r.status, 1, r.out);
  assert.equal(r.lines.length, 1, r.out);
  assert.ok(r.lines[0].includes(ORCH_JSON), r.out);
  assert.ok(r.lines[0].includes(`line ${at + 2}: duplicate key "status"`), r.out);
});

test('duplicateKeys finds a repeat in one object and not the same key elsewhere', () => {
  assert.deepEqual(duplicateKeys('{"a":1,"a":2}'), [{ key: 'a', line: 1 }]);
  assert.deepEqual(duplicateKeys('{"a":{"a":1},"b":[{"a":1},{"a":2}],"c":["a","a"]}'), []);
  assert.deepEqual(duplicateKeys('{"s":"{\\"a\\":1,\\"a\\":2} \\\\","a":1}'), []);
  assert.deepEqual(duplicateKeys('{\n"a":1,\n"b":2,\n"a":3\n}'), [{ key: 'a', line: 4 }]);
});

test('two entries sharing an ID in one file fail and name both entries', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  const first = find(cat, 'ORCH-009');
  const second = find(cat, 'ORCH-010');
  second.entry.id = 'ORCH-009';
  writeJson(root, ORCH_JSON, cat);
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  const line = r.lines.find((l) => l.includes('duplicate ID'));
  assert.ok(line, r.out);
  assert.ok(line.includes('(ORCH-009)'), line);
  assert.ok(line.includes(`sections[${second.s}].entries[${second.e}]`), line);
  assert.ok(line.includes(`sections[${first.s}].entries[${first.e}]`), line);
});

test('two entries sharing an ID across two files fail and name both entries', (t) => {
  const root = makeRoot(t);
  const orch = find(readJson(root, ORCH_JSON), 'ORCH-001');
  writeJson(root, 'kanon/catalog/http-api.json', httpApiCatalog('ORCH-001'));
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  const line = r.lines.find((l) => l.includes('duplicate ID'));
  assert.ok(line, r.out);
  assert.ok(line.includes('kanon/catalog/http-api.json'), line);
  assert.ok(line.includes(ORCH_JSON), line);
  assert.ok(line.includes(`sections[${orch.s}].entries[${orch.e}]`), line);
  assert.ok(line.includes('sections[0].entries[0]'), line);
});

test('reference edited by hand fails and names the reference, the line and its ID', (t) => {
  const root = makeRoot(t);
  const lines = read(root, ORCH_REF).split('\n');
  const at = lines.findIndex((l) => l.startsWith('- `ORCH-005`'));
  assert.ok(at > 0);
  lines[at] = lines[at].replace('**MUST**', '**SHOULD**');
  writeFileSync(path.join(root, ORCH_REF), lines.join('\n'));
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.equal(r.lines.length, 1, r.out);
  assert.ok(r.lines[0].includes(ORCH_REF), r.out);
  assert.ok(r.lines[0].includes(`line ${at + 1}`), r.out);
  assert.ok(r.lines[0].includes('(ORCH-005)'), r.out);
});

test('an edited nested line names the ID of the entry it belongs to', (t) => {
  const root = makeRoot(t);
  const lines = read(root, ORCH_REF).split('\n');
  const at = lines.findIndex((l) => l.startsWith('  - `config()`'));
  assert.ok(at > 0);
  lines[at] += ' edited';
  writeFileSync(path.join(root, ORCH_REF), lines.join('\n'));
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.ok(r.lines[0].includes(`line ${at + 1}`), r.out);
  assert.ok(r.lines[0].includes('(ORCH-008)'), r.out);
});

test('a missing reference fails and names it', (t) => {
  const root = makeRoot(t);
  rmSync(path.join(root, ORCH_REF));
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.ok(r.lines[0].includes(ORCH_REF), r.out);
});

// A second family with its generated reference must not change what a single-problem test reports.
test('a second family that is in order adds no problem to a one-problem result', (t) => {
  const root = makeRoot(t);
  writeJson(root, 'kanon/catalog/http-api.json', httpApiCatalog());
  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  assert.equal(run(root, 'check').status, 0);

  const cat = readJson(root, ORCH_JSON);
  const { s, e, entry } = find(cat, 'ORCH-005');
  delete entry.keyword;
  writeJson(root, ORCH_JSON, cat);
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.equal(r.lines.length, 1, r.out);
  assert.ok(r.lines[0].includes(`sections[${s}].entries[${e}] (ORCH-005)`), r.out);
});

test('keyword that differs from the first bold keyword in rule fails', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  const { s, e, entry } = find(cat, 'ORCH-005');
  assert.equal(entry.keyword, 'MUST');
  entry.keyword = 'SHOULD';
  writeJson(root, ORCH_JSON, cat);
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.equal(r.lines.length, 1, r.out);
  assert.ok(r.lines[0].includes(`sections[${s}].entries[${e}] (ORCH-005)`), r.out);
  assert.ok(r.lines[0].includes('keyword'), r.out);
});

// The foreign prefix is ZZ, which no real family uses, so converting any real family cannot make this ID a duplicate.
test('ID with another family prefix fails', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  find(cat, 'ORCH-005').entry.id = 'ZZ-005';
  writeJson(root, ORCH_JSON, cat);
  writeFileSync(
    path.join(root, ORCH_REF),
    read(root, ORCH_REF).replace('`ORCH-005`', '`ZZ-005`')
  );
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.equal(r.lines.length, 1, r.out);
  assert.ok(r.lines[0].includes('(ZZ-005)'), r.out);
  assert.ok(r.lines[0].includes('ORCH'), r.out);
});

test('a deprecated entry is left out, and a new entry with its ID fails check', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  const { sec, entry } = find(cat, 'ORCH-005');
  entry.status = 'deprecated';
  writeJson(root, ORCH_JSON, cat);

  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  const text = read(root, ORCH_REF);
  assert.ok(!text.includes('ORCH-005'));
  assert.ok(!text.includes('recoverIfPastDue'));
  assert.ok(text.includes('`ORCH-004`') && text.includes('`ORCH-006`'));
  assert.equal(run(root, 'check').status, 0);

  sec.entries.push({ ...entry, status: 'active' });
  writeJson(root, ORCH_JSON, cat);
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.ok(r.lines.some((l) => l.includes('duplicate ID') && l.includes('(ORCH-005)')), r.out);
});

test('a candidate entry is left out of the generated reference', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  find(cat, 'ORCH-005').entry.status = 'candidate';
  writeJson(root, ORCH_JSON, cat);
  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  const text = read(root, ORCH_REF);
  assert.ok(!text.includes('ORCH-005') && !text.includes('recoverIfPastDue'));
  assert.ok(text.includes('`ORCH-004`') && text.includes('`ORCH-006`'));
  assert.equal(run(root, 'check').status, 0);
});

test('generate writes detect.json with the exact shape, active rules only, sorted by ID', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  find(cat, 'ORCH-005').entry.status = 'deprecated';
  find(cat, 'ORCH-006').entry.status = 'candidate';
  const { entry: bare } = find(cat, 'ORCH-004');
  delete bare.detect;
  find(cat, 'ORCH-007').entry.detect = { paths: ['app/**/Zed.php', 'a/*.php'], signals: ['b()', 'a()'] };
  find(cat, 'ORCH-008').entry.detect = { signals: ['only()'] };
  writeJson(root, ORCH_JSON, cat);
  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  assert.ok(gen.lines.includes(`wrote ${DETECT}`), gen.out);

  const text = read(root, DETECT);
  assert.ok(text.endsWith('}\n') && text.startsWith('{\n  "generated"'));
  const data = JSON.parse(text);
  assert.deepEqual(Object.keys(data), ['generated', 'rules']);
  assert.equal(data.generated, 'From kanon/catalog by kanon/scripts/catalog.mjs generate. Do not edit.');
  assert.equal(text, JSON.stringify(data, null, 2) + '\n');

  const ids = data.rules.map((r) => r.id);
  assert.deepEqual(ids, [...ids].sort());
  assert.ok(!ids.includes('ORCH-005') && !ids.includes('ORCH-006'));
  const active = new Set();
  for (const name of readdirSync(path.join(root, 'kanon/catalog'))) {
    if (name === 'schema.json' || name === 'families.json') continue;
    const c = readJson(root, `kanon/catalog/${name}`);
    for (const sec of c.sections) {
      for (const e of sec.entries) if (typeof e === 'object' && e.id && e.status === 'active') active.add(e.id);
    }
  }
  assert.deepEqual(ids, [...active].sort());

  const byId = new Map(data.rules.map((r) => [r.id, r]));
  assert.deepEqual(Object.keys(byId.get('ORCH-004')), ['id', 'family', 'keyword']);
  const seven = byId.get('ORCH-007');
  assert.deepEqual(Object.keys(seven), ['id', 'family', 'keyword', 'paths', 'signals']);
  assert.deepEqual(seven.paths, ['app/**/Zed.php', 'a/*.php']);
  assert.deepEqual(seven.signals, ['b()', 'a()']);
  assert.deepEqual(Object.keys(byId.get('ORCH-008')), ['id', 'family', 'keyword', 'signals']);
  assert.equal(seven.family, 'orchestration-di');
  assert.equal(seven.keyword, find(cat, 'ORCH-007').entry.keyword);
  assert.equal(run(root, 'check').status, 0);
});

test('a missing detect.json fails check and names it', (t) => {
  const root = makeRoot(t);
  rmSync(path.join(root, DETECT), { force: true });
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.equal(r.lines.length, 1, r.out);
  assert.ok(r.lines[0].startsWith(`${DETECT}: missing; run "node kanon/scripts/catalog.mjs generate"`), r.out);
});

test('a drifted detect.json fails check, and a catalog detect edit without generate drifts it', (t) => {
  const root = makeRoot(t);
  writeFileSync(path.join(root, DETECT), read(root, DETECT).replace('"rules"', '"rulez"'));
  let r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.equal(r.lines.length, 1, r.out);
  assert.ok(r.lines[0].startsWith(`${DETECT}: `), r.out);
  assert.ok(r.lines[0].includes('generated') && r.lines[0].includes('node kanon/scripts/catalog.mjs generate'), r.out);

  assert.equal(run(root, 'generate').status, 0);
  assert.equal(run(root, 'check').status, 0);
  const cat = readJson(root, ORCH_JSON);
  find(cat, 'ORCH-004').entry.detect = { signals: ['drift()'] };
  writeJson(root, ORCH_JSON, cat);
  r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.ok(r.lines.some((l) => l.startsWith(`${DETECT}: `)), r.out);
});

test('the committed detect.json equals what generate produces from the repo catalog', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-detect-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(path.join(repoRoot, 'kanon', 'catalog'), path.join(root, 'kanon', 'catalog'), { recursive: true });
  assert.equal(run(root, 'generate').status, 0);
  assert.equal(read(repoRoot, DETECT), read(root, DETECT));
});

test('generate writes nothing when the catalog has a problem', (t) => {
  const root = makeRoot(t);
  const before = read(root, ORCH_REF);
  const cat = readJson(root, ORCH_JSON);
  delete find(cat, 'ORCH-005').entry.keyword;
  find(cat, 'ORCH-006').entry.status = 'deprecated';
  writeJson(root, ORCH_JSON, cat);
  const gen = run(root, 'generate');
  assert.equal(gen.status, 1, gen.out);
  assert.equal(gen.lines.length, 1, gen.out);
  assert.ok(gen.lines[0].includes('(ORCH-005)'), gen.out);
  assert.equal(read(root, ORCH_REF), before, 'the reference was rewritten');

  rmSync(path.join(root, ORCH_REF));
  assert.equal(run(root, 'generate').status, 1);
  assert.ok(!existsSync(path.join(root, ORCH_REF)), 'the reference was created');
});

test('an ID removed since the base ref fails check --base', (t) => {
  const dir = makeRepo(t);
  const base = commit(dir, 'base');
  assert.equal(run(dir, 'check', '--base', base).status, 0);

  const cat = readJson(dir, ORCH_JSON);
  const { sec, e } = find(cat, 'ORCH-005');
  sec.entries.splice(e, 1);
  writeJson(dir, ORCH_JSON, cat);
  assert.equal(run(dir, 'generate').status, 0);
  assert.equal(run(dir, 'check').status, 0, 'without --base the removal is not a problem');

  const r = run(dir, 'check', '--base', base);
  assert.equal(r.status, 1);
  assert.equal(r.lines.length, 1, r.out);
  assert.ok(r.lines[0].includes('ORCH-005'), r.out);
  assert.ok(r.lines[0].includes(ORCH_JSON), r.out);
  assert.ok(r.lines[0].includes(base), r.out);
  assert.ok(r.lines[0].includes(`(merge-base ${base.slice(0, 7)})`), r.out);
});

// A commit in a separate repo (no shared history with `dir`), fetched into `dir`. `files` maps path -> text.
function unrelatedCommit(t, dir, files) {
  const other = mkdtempSync(path.join(tmpdir(), 'kanon-unrelated-'));
  t.after(() => rmSync(other, { recursive: true, force: true }));
  git(other, 'init', '-q');
  git(other, 'config', 'user.name', 'Catalog Test');
  git(other, 'config', 'user.email', 'catalog-test@example.invalid');
  git(other, 'config', 'commit.gpgsign', 'false');
  git(other, 'config', 'core.hooksPath', '/dev/null');
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(other, file)), { recursive: true });
    writeFileSync(path.join(other, file), text);
  }
  const sha = commit(other, 'unrelated');
  git(dir, 'fetch', '-q', other, sha);
  return sha;
}

// With no merge-base (unrelated histories) check reads the ref tip.
test('check --base passes when the unrelated base ref has no catalog', (t) => {
  const dir = makeRepo(t);
  commit(dir, 'base');
  const noCatalog = unrelatedCommit(t, dir, { 'README.md': 'no catalog yet\n' });
  const r = run(dir, 'check', '--base', noCatalog);
  assert.equal(r.status, 0, r.out);
});

test('check --base reads the tip of a ref with no merge-base and fails on an ID HEAD lacks', (t) => {
  const dir = makeRepo(t);
  commit(dir, 'base');
  const cat = readJson(dir, ORCH_JSON);
  cat.sections[0].entries.push({ ...find(cat, 'ORCH-005').entry, id: 'ORCH-999' });
  const tip = unrelatedCommit(t, dir, { [ORCH_JSON]: JSON.stringify(cat) });
  const r = run(dir, 'check', '--base', tip);
  assert.equal(r.status, 1, r.out);
  assert.ok(r.lines.some((l) => l.includes('ORCH-999') && l.includes(`(tip ${tip.slice(0, 7)})`)), r.out);
});

test('check --base reads the IDs at the merge-base, not at the tip of the ref', (t) => {
  const dir = makeRepo(t);
  commit(dir, 'base');
  git(dir, 'branch', '-M', 'main');
  git(dir, 'checkout', '-q', '-b', 'feature');
  git(dir, 'checkout', '-q', 'main');
  // The ID main gains must be one no feature branch can have, whichever real families are converted by then,
  // so the family is a test-only row (prefix ZZ) added to families.json too.
  const rows = readJson(dir, 'kanon/catalog/families.json');
  rows.push({ family: 'zz-test', prefix: 'ZZ', reference: 'kanon/zz-test/references/zz-test.md' });
  writeJson(dir, 'kanon/catalog/families.json', rows);
  const zz = httpApiCatalog('ZZ-001');
  zz.family = 'zz-test';
  zz.sections[0].entries[0].family = 'zz-test';
  writeJson(dir, 'kanon/catalog/zz-test.json', zz);
  assert.equal(run(dir, 'generate').status, 0);
  assert.ok(existsSync(path.join(dir, 'kanon/zz-test/references/zz-test.md')));
  commit(dir, 'main gains a family');
  git(dir, 'checkout', '-q', 'feature');

  const behind = run(dir, 'check', '--base', 'main');
  assert.equal(behind.status, 0, behind.out);
  assert.ok(!behind.out.includes('ZZ-001'), 'a branch behind main must not be asked to keep IDs it never had');

  const cat = readJson(dir, ORCH_JSON);
  const { sec, e } = find(cat, 'ORCH-005');
  sec.entries.splice(e, 1);
  writeJson(dir, ORCH_JSON, cat);
  assert.equal(run(dir, 'generate').status, 0);
  const r = run(dir, 'check', '--base', 'main');
  assert.equal(r.status, 1, 'an ID present at the merge-base is still protected');
  assert.equal(r.lines.length, 1, r.out);
  assert.ok(r.lines[0].includes('ORCH-005'), r.out);
  assert.ok(!r.out.includes('ZZ-001'), r.out);
});

test('check --base fails when the ref does not exist', (t) => {
  const dir = makeRepo(t);
  commit(dir, 'base');
  const r = run(dir, 'check', '--base', 'origin/nope');
  assert.equal(r.status, 1);
  assert.ok(r.out.includes('origin/nope'), r.out);
  assert.ok(r.out.includes('does not exist'), r.out);
});

test('running the script through a symlink still checks and exits 1 on a problem', (t) => {
  const root = makeRoot(t);
  rmSync(path.join(root, ORCH_REF));
  const links = mkdtempSync(path.join(tmpdir(), 'kanon-link-'));
  t.after(() => rmSync(links, { recursive: true, force: true }));
  const link = path.join(links, 'catalog-link.mjs');
  symlinkSync(script, link);
  const r = spawnSync(process.execPath, [link, 'check', '--root', root], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(ORCH_REF), r.stdout);
});

// Importing the module must not run the CLI, whatever argv[1] holds (here a path that is not a file).
test('importing the module does not run main and does not throw', () => {
  const code = `await import(${JSON.stringify(pathToFileURL(script).href)})`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, 'not-a-file'], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout + r.stderr, '', 'importing printed output, so main ran or something threw');
});

test('--preserve-symlinks-main through a symlink still checks and exits 1 on a problem', (t) => {
  const root = makeRoot(t);
  rmSync(path.join(root, ORCH_REF));
  const links = mkdtempSync(path.join(tmpdir(), 'kanon-link-'));
  t.after(() => rmSync(links, { recursive: true, force: true }));
  const link = path.join(links, 'catalog-link.mjs');
  symlinkSync(script, link);
  const r = spawnSync(process.execPath, ['--preserve-symlinks-main', link, 'check', '--root', root], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(ORCH_REF), r.stdout);
});

// A newline in a rendered text field would add lines to the reference and shift the line-to-ID mapping.
test('a line break in a rendered text field fails check', (t) => {
  const mutations = {
    title: (cat) => (cat.title += '\nextra'),
    intro: (cat) => cat.intro.push('one\ntwo'),
    heading: (cat) => (cat.sections[0].heading += '\nextra'),
    'section intro': (cat) => cat.sections[0].intro.push('one\ntwo'),
    rule: (cat) => (find(cat, 'ORCH-005').entry.rule += '\n- injected'),
    'rule with a carriage return': (cat) => (find(cat, 'ORCH-005').entry.rule += '\r- injected'),
    items: (cat) => (find(cat, 'ORCH-008').entry.items[0] += '\n  - injected'),
    note: (cat) => cat.sections[0].entries.push({ note: 'one\ntwo' }),
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const root = makeRoot(t);
    const cat = readJson(root, ORCH_JSON);
    mutate(cat);
    writeJson(root, ORCH_JSON, cat);
    const r = run(root, 'check');
    assert.equal(r.status, 1, `${name}: ${r.out}`);
    assert.ok(r.lines.some((l) => l.includes('does not match pattern')), `${name}: ${r.out}`);
  }
});

// The line pattern must stay linear: a long line that ends in a line break used to cost quadratic time.
test('a long text field with a line break is rejected quickly', async () => {
  const { validate } = await import('./catalog.mjs');
  const schema = JSON.parse(readFileSync(path.join(repoRoot, 'kanon', 'catalog', 'schema.json'), 'utf8'));
  const line = { $ref: '#/$defs/line', $defs: schema.$defs };
  const started = performance.now();
  const errors = validate(line, 'a'.repeat(40000) + '\n');
  const took = performance.now() - started;
  assert.equal(errors.length, 1);
  assert.ok(took < 500, `took ${took.toFixed(0)} ms`);
  assert.deepEqual(validate(line, '  ok  '), []);
  assert.equal(validate(line, '   ').length, 1);
});

test('the validator throws on a schema keyword it does not implement', async () => {
  const { validate } = await import('./catalog.mjs');
  assert.throws(() => validate({ type: 'string', minLength: 1 }, 'x'), /minLength/);
  assert.throws(
    () => validate({ $defs: { a: { type: 'string', format: 'email' } }, type: 'string' }, 'x'),
    /format/
  );
  // A bad keyword in a oneOf branch is found even when an earlier branch matches.
  assert.throws(
    () => validate({ oneOf: [{ type: 'string' }, { type: 'number', multipleOf: 2 }] }, 'x'),
    /multipleOf/
  );
  // A property that happens to be named like a keyword is a name, not a keyword.
  assert.deepEqual(
    validate({ type: 'object', properties: { items: { type: 'string' } } }, { items: 'x' }),
    []
  );
});

test('check fails when schema.json uses a keyword the validator lacks', (t) => {
  const root = makeRoot(t);
  const schema = readJson(root, 'kanon/catalog/schema.json');
  schema.$defs.entry.properties.rule.minLength = 3;
  writeJson(root, 'kanon/catalog/schema.json', schema);
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.ok(r.out.includes('minLength'), r.out);
});

// Names that Object.prototype also has must be treated like any other key.
test('the validator is not fooled by keys named like Object.prototype members', async () => {
  const { validate } = await import('./catalog.mjs');
  const strict = { type: 'object', additionalProperties: false, properties: { id: { type: 'string' } } };
  for (const key of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    const value = JSON.parse(`{"id": "x", "${key}": 1}`);
    const messages = validate(strict, value).map((e) => e.message);
    assert.deepEqual(messages, [`unknown property "${key}"`], key);
  }
  const needs = { type: 'object', required: ['toString', 'constructor'] };
  assert.equal(validate(needs, {}).length, 2);
  assert.deepEqual(validate(needs, JSON.parse('{"toString": 1, "constructor": 2}')), []);
  const declared = { type: 'object', properties: { constructor: { type: 'string' } } };
  assert.equal(validate(declared, {}).length, 0);
  assert.equal(validate(declared, JSON.parse('{"constructor": 1}')).length, 1);
});

test('an entry with a constructor key fails check', (t) => {
  const root = makeRoot(t);
  const text = read(root, ORCH_JSON).replace('"id": "ORCH-005",', '"id": "ORCH-005", "constructor": "x",');
  assert.notEqual(text, read(root, ORCH_JSON));
  writeFileSync(path.join(root, ORCH_JSON), text);
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.ok(r.lines.some((l) => l.includes('(ORCH-005)') && l.includes('unknown property "constructor"')), r.out);
});

test('the validator enforces type, required, enum, pattern, items, minItems and additionalProperties', async () => {
  const { validate } = await import('./catalog.mjs');
  const schema = {
    type: 'object',
    required: ['id', 'kind'],
    additionalProperties: false,
    properties: {
      id: { type: 'string', pattern: '^[A-Z]+-[0-9]{3}$' },
      kind: { enum: ['a', 'b'] },
      list: { type: 'array', minItems: 1, items: { type: 'string' } },
    },
  };
  const messages = (data) => validate(schema, data).map((e) => e.message);
  assert.deepEqual(messages({ id: 'ORCH-001', kind: 'a', list: ['x'] }), []);
  assert.match(messages({ kind: 'a' }).join('\n'), /missing required property "id"/);
  assert.match(messages({ id: 'orch-1', kind: 'a' }).join('\n'), /pattern/);
  assert.match(messages({ id: 'ORCH-001', kind: 'c' }).join('\n'), /one of/);
  assert.match(messages({ id: 'ORCH-001', kind: 'a', extra: 1 }).join('\n'), /unknown property "extra"/);
  assert.match(messages({ id: 'ORCH-001', kind: 'a', list: [] }).join('\n'), /at least 1/);
  assert.match(messages({ id: 'ORCH-001', kind: 'a', list: [1] }).join('\n'), /expected string/);
  assert.match(messages(['x']).join('\n'), /expected object/);
});

// Inner whitespace is collapsed: prose files may wrap a span across a line break that `generate` never writes.
const spans = (text) => (text.match(/`[^`]+`/g) ?? []).map((s) => s.replace(/\s+/g, ' '));

// The families of `root` that have a catalog file, with their prefix-table row.
const convertedRows = (root) =>
  readJson(root, 'kanon/catalog/families.json').filter((row) =>
    !row.shared && existsSync(path.join(root, 'kanon', 'catalog', `${row.family}.json`))
  );

// Checks every converted family of `root` against `<fixturesDir>/<family>.base.md` and against the
// reference on disk in `diskRoot`. Returns one message per problem; a missing fixture is reported
// before anything is generated.
function baseFixtureProblems(root, fixturesDir, diskRoot) {
  const rows = convertedRows(root);
  const problems = [];
  const bases = new Map();
  for (const row of rows) {
    const file = path.join(fixturesDir, `${row.family}.base.md`);
    if (existsSync(file)) bases.set(row.family, readFileSync(file, 'utf8'));
    else problems.push(`${row.family}: missing base fixture ${file}`);
  }
  if (problems.length > 0) return problems;
  for (const row of rows) rmSync(path.join(root, row.reference), { force: true });
  const gen = run(root, 'generate');
  if (gen.status !== 0) return [`generate failed: ${gen.out}`];
  for (const row of rows) {
    const text = read(root, row.reference);
    const base = normalizeBase(bases.get(row.family));
    // The pre-move text of the family: its entries of a viewed scope are in the view's file now.
    const preMove = render(readJson(root, `kanon/catalog/${row.family}.json`)).text;
    const body = stripIds(stripHeader(preMove));
    if (collapse(body) !== collapse(base)) {
      problems.push(`${row.family}: words differ from the base fixture`);
    }
    if (JSON.stringify(spans(body)) !== JSON.stringify(spans(base))) {
      problems.push(`${row.family}: code spans differ from the base fixture`);
    }
    if (text !== read(diskRoot, row.reference)) {
      problems.push(`${row.family}: generated text differs from ${row.reference} on disk`);
    }
  }
  return problems;
}

test('words and code spans of every converted family match its base fixture (criterion 2)', (t) => {
  const root = makeRoot(t);
  assert.ok(convertedRows(root).some((row) => row.family === 'orchestration-di'));
  assert.deepEqual(baseFixtureProblems(root, fixtures, repoRoot), []);
  const base = readFileSync(path.join(fixtures, 'orchestration-di.base.md'), 'utf8');
  assert.equal(spans(base).length, 119);
});

test('a converted family with no base fixture is reported by name', (t) => {
  const root = makeRoot(t);
  const zz = httpApiCatalog('ZZ-001');
  zz.family = 'zz-test';
  for (const sec of zz.sections) for (const entry of sec.entries) entry.family = 'zz-test';
  writeJson(root, 'kanon/catalog/zz-test.json', zz);
  const rows = readJson(root, 'kanon/catalog/families.json');
  rows.push({ family: 'zz-test', prefix: 'ZZ', reference: 'kanon/zz/references/zz-test.md' });
  writeJson(root, 'kanon/catalog/families.json', rows);
  assert.deepEqual(baseFixtureProblems(root, fixtures, repoRoot), [
    `zz-test: missing base fixture ${path.join(fixtures, 'zz-test.base.md')}`,
  ]);
});

test('code spans that differ only in inner whitespace match the base fixture', (t) => {
  const root = makeRoot(t);
  const zz = httpApiCatalog('ZZ-001');
  zz.family = 'zz-test';
  for (const sec of zz.sections) {
    for (const entry of sec.entries) {
      entry.family = 'zz-test';
      entry.rule = 'Classes **MUST** be `final readonly`.';
    }
  }
  writeJson(root, 'kanon/catalog/zz-test.json', zz);
  const rows = readJson(root, 'kanon/catalog/families.json');
  rows.push({ family: 'zz-test', prefix: 'ZZ', reference: 'kanon/zz/references/zz-test.md' });
  writeJson(root, 'kanon/catalog/families.json', rows);

  const fixturesDir = mkdtempSync(path.join(tmpdir(), 'kanon-fixtures-'));
  t.after(() => rmSync(fixturesDir, { recursive: true, force: true }));
  for (const name of readdirSync(fixtures)) {
    if (name.endsWith('.base.md')) cpSync(path.join(fixtures, name), path.join(fixturesDir, name));
  }

  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  const generated = stripIds(stripHeader(read(root, 'kanon/zz/references/zz-test.md')));
  assert.ok(generated.includes('`final readonly`'));
  const fixtureFile = path.join(fixturesDir, 'zz-test.base.md');

  writeFileSync(fixtureFile, generated.replace('`final readonly`', '`final\n  readonly`'));
  assert.deepEqual(baseFixtureProblems(root, fixturesDir, root), []);

  writeFileSync(fixtureFile, generated.replace('`final readonly`', '`final\n  mutable`'));
  assert.ok(
    baseFixtureProblems(root, fixturesDir, root).includes(
      'zz-test: code spans differ from the base fixture'
    )
  );
});

test('every converted family keeps why inside its rule or items', () => {
  for (const row of convertedRows(repoRoot)) {
    const cat = readJson(repoRoot, `kanon/catalog/${row.family}.json`);
    if (cat.render_notes === true) continue;
    for (const e of cat.sections.flatMap((s) => s.entries)) {
      if (!('why' in e)) continue;
      const texts = [e.rule, ...(e.items ?? [])].filter((x) => typeof x === 'string');
      assert.ok(
        texts.some((x) => x.includes(e.why)),
        `${row.family} ${e.id}: why is not a substring of rule or of an item`
      );
    }
  }
});

test('why is a substring of rule (criterion 3)', () => {
  const cat = readJson(repoRoot, ORCH_JSON);
  const entries = cat.sections.flatMap((s) => s.entries);
  assert.equal(entries.length, 49);
  const orchId = (n) => `ORCH-${String(n).padStart(3, '0')}`;
  assert.deepEqual(
    entries.map((e) => e.id),
    [
      ...Array.from({ length: 10 }, (_, i) => orchId(i + 1)),
      orchId(40),
      orchId(41),
      ...Array.from({ length: 11 }, (_, i) => orchId(i + 11)),
      orchId(38),
      ...Array.from({ length: 4 }, (_, i) => orchId(i + 22)),
      orchId(43),
      orchId(44),
      orchId(47),
      orchId(48),
      orchId(49),
      ...Array.from({ length: 3 }, (_, i) => orchId(i + 26)),
      orchId(42),
      ...Array.from({ length: 4 }, (_, i) => orchId(i + 29)),
      orchId(39),
      orchId(46),
      ...Array.from({ length: 4 }, (_, i) => orchId(i + 33)),
      orchId(45),
      orchId(37),
    ]
  );
  for (const e of entries) {
    if ('why' in e) assert.ok(e.rule.includes(e.why), `${e.id}: why is not a substring of rule`);
  }
  assert.ok(entries.some((e) => 'why' in e));
});

test('paths: referenced files exist and orchestration keeps its path (criterion 4)', () => {
  const families = readJson(repoRoot, 'kanon/catalog/families.json');
  assert.equal(families.length, 77);
  const orch = families.find((f) => f.family === 'orchestration-di');
  assert.equal(orch.reference, ORCH_REF);
  assert.equal(orch.prefix, 'ORCH');

  const dirs = [
    'kanon/laravel-kanon/references',
    'kanon/symfony-kanon/references',
    'kanon/php-kanon/references',
    'kanon/core-kanon/references',
    'kanon/kanon-pr-audit/references',
    'kanon/kanon-codebase-audit/references',
    'kanon/nextjs-kanon/references',
    'kanon/go-kanon/references',
    'kanon/nextjs-kanon/references/add-ons',
    'kanon/nextjs-kanon/references/overlays',
    'kanon/vue-kanon/references',
    'kanon/nuxt-kanon/references',
    'kanon/mysql-kanon/references',
    'kanon/postgresql-kanon/references',
    'kanon/laravel-octane-swoole-kanon/references',
  ];
  const named = new Set();
  for (const skill of ['laravel-kanon', 'laravel-kanon-audit', 'kanon-pr-audit', 'kanon-codebase-audit', 'symfony-kanon', 'php-kanon', 'nextjs-kanon', 'core-kanon', 'vue-kanon', 'go-kanon', 'nuxt-kanon', 'mysql-kanon', 'postgresql-kanon', 'laravel-octane-swoole-kanon']) {
    const text = read(repoRoot, `kanon/${skill}/SKILL.md`);
    for (const m of text.matchAll(/`(?:\.\.\/core-kanon\/)?(?:references\/)?(?:add-ons\/|overlays\/)?([a-z][a-z0-9-]*)\.md`/g)) named.add(m[1]);
  }
  assert.ok(named.size >= 14, `skills name ${named.size} reference files`);
  for (const name of named) {
    assert.ok(
      dirs.some((d) => existsSync(path.join(repoRoot, d, `${name}.md`))),
      `${name}.md is named by a Kanon SKILL.md but missing`
    );
  }
  for (const f of families.filter((r) => !r.shared)) {
    assert.ok(named.has(f.family), `${f.family} is not named by a Kanon SKILL.md`);
    assert.ok(existsSync(path.join(repoRoot, f.reference)), `${f.reference} is missing`);
  }
});

test('the language skills name the core layer and core-kanon has its Normative language section', () => {
  for (const skill of ['php-kanon', 'nextjs-kanon']) {
    const text = read(repoRoot, `kanon/${skill}/SKILL.md`);
    assert.ok(text.includes('../core-kanon/references/core.md'), `${skill}/SKILL.md names ../core-kanon/references/core.md`);
    assert.ok(existsSync(path.resolve(repoRoot, 'kanon', skill, '../core-kanon/references/core.md')), `${skill}: that path resolves`);
  }
  const core = read(repoRoot, 'kanon/core-kanon/SKILL.md');
  assert.match(core, /^name: core-kanon$/m);
  assert.match(core, /^## Normative language$/m);
  // laravel-kanon and symfony-kanon keep reading php-kanon only.
  for (const skill of ['laravel-kanon', 'symfony-kanon']) assert.ok(!read(repoRoot, `kanon/${skill}/SKILL.md`).includes('core-kanon'), skill);
});

// The IDs of the rule lines in a generated reference.
const idsIn = (text) => [...text.matchAll(/^(?:- |\d+\. )`([A-Z]+-\d{3})`/gm)].map((m) => m[1]);

test('language-agnostic IDs: the catalog and the generated references agree, core.md has them and no other reference does', () => {
  const rows = readJson(repoRoot, 'kanon/catalog/families.json');
  const expected = [];
  const preMove = new Map();
  for (const row of rows.filter((r) => r.view === undefined && !r.shared)) {
    const catalog = readJson(repoRoot, `kanon/catalog/${row.family}.json`);
    const { text, ids } = render(catalog);
    const lines = text.split('\n');
    for (const section of catalog.sections) {
      for (const entry of section.entries) {
        if (entry.id !== undefined && entry.status === 'active' && entry.scope === 'language-agnostic') {
          expected.push(entry.id);
          // the entry's block of lines in the pre-move text of its family
          preMove.set(entry.id, lines.filter((_, i) => ids[i] === entry.id && lines[i] !== ''));
        }
      }
    }
  }
  assert.ok(expected.length >= 13, `${expected.length} language-agnostic entries`);
  const view = rows.find((r) => r.view === 'language-agnostic');
  assert.deepEqual(idsIn(read(repoRoot, view.reference)).sort(), [...expected].sort());
  for (const row of rows.filter((r) => r.view === undefined && !r.shared)) {
    const generated = new Set(idsIn(read(repoRoot, row.reference)));
    for (const id of expected) assert.ok(!generated.has(id), `${id} is rendered in ${row.reference}`);
  }
  // Wording unchanged: every line of an entry's pre-move block is in core.md, in order.
  const coreLines = read(repoRoot, view.reference).split('\n');
  for (const [id, block] of preMove) {
    const at = coreLines.indexOf(block[0]);
    assert.notEqual(at, -1, `${id} rule line is in core.md`);
    assert.deepEqual(coreLines.slice(at, at + block.length), block, id);
  }
});

// A temp root with a Laravel-ish family of two entries, one language-agnostic, and a scope view row.
function makeViewRoot(t, extraRows = []) {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-view-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'kanon', 'catalog'), { recursive: true });
  cpSync(path.join(repoRoot, 'kanon', 'catalog', 'schema.json'), path.join(root, 'kanon', 'catalog', 'schema.json'));
  const catalog = httpApiCatalog('HTTP-001');
  catalog.sections[0].entries.push({
    id: 'HTTP-002',
    family: 'http-api',
    scope: 'language-agnostic',
    keyword: 'SHOULD',
    rule: 'A guard clause **SHOULD** come first.',
    status: 'active',
  });
  writeJson(root, 'kanon/catalog/http-api.json', catalog);
  writeJson(root, 'kanon/catalog/families.json', [
    { family: 'http-api', prefix: 'HTTP', reference: 'kanon/x/references/http-api.md' },
    { family: 'core', reference: 'kanon/core/references/core.md', view: 'language-agnostic' },
    ...extraRows,
  ]);
  return root;
}

test('a view row writes its scope\'s active entries to its own file, and the source family stops rendering them', (t) => {
  const root = makeViewRoot(t);
  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  assert.match(read(root, 'kanon/x/references/http-api.md'), /HTTP-001/);
  assert.doesNotMatch(read(root, 'kanon/x/references/http-api.md'), /HTTP-002/);
  const core = read(root, 'kanon/core/references/core.md');
  assert.match(core, /^- `HTTP-002` A guard clause \*\*SHOULD\*\* come first\.$/m);
  assert.doesNotMatch(core, /HTTP-001/);
  assert.equal(run(root, 'check').status, 0);
  // detect.json lists the moved entry under the view's family, as the audit reports it.
  const detect = JSON.parse(read(root, DETECT));
  assert.deepEqual(detect.rules.map((r) => [r.id, r.family]), [['HTTP-001', 'http-api'], ['HTTP-002', 'core']]);
  // the entry keeps its source family and its prefix
  assert.equal(find(readJson(root, 'kanon/catalog/http-api.json'), 'HTTP-002').entry.family, 'http-api');
});

test('a view file edited by hand, or missing, fails check', (t) => {
  const root = makeViewRoot(t);
  assert.equal(run(root, 'generate').status, 0);
  writeFileSync(path.join(root, 'kanon/core/references/core.md'), read(root, 'kanon/core/references/core.md').replace('come first', 'come last'));
  const edited = run(root, 'check');
  assert.equal(edited.status, 1);
  assert.ok(edited.lines.some((l) => l.startsWith('kanon/core/references/core.md: line ') && l.includes('(HTTP-002)')), edited.out);
  rmSync(path.join(root, 'kanon/core/references/core.md'));
  const missing = run(root, 'check');
  assert.ok(missing.lines.some((l) => l.startsWith('kanon/core/references/core.md: missing')), missing.out);
});

test('a source family file that still renders a moved entry fails check', (t) => {
  const root = makeViewRoot(t);
  assert.equal(run(root, 'generate').status, 0);
  const file = 'kanon/x/references/http-api.md';
  writeFileSync(path.join(root, file), read(root, file) + '- `HTTP-002` A guard clause **SHOULD** come first.\n');
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.ok(r.lines.some((l) => l.startsWith(`${file}: line `)), r.out);
});

test('a family with a row in families.json and no catalog file fails check without --base, and generate writes nothing', (t) => {
  const root = makeRoot(t);
  const file = 'kanon/catalog/symfony-console.json';
  rmSync(path.join(root, file));
  const before = read(root, DETECT);
  for (const command of ['generate', 'check']) {
    const r = run(root, command);
    assert.equal(r.status, 1, r.out);
    assert.ok(r.lines.includes(`${file}: missing; "symfony-console" has a row in kanon/catalog/families.json`), r.out);
  }
  assert.equal(read(root, DETECT), before);
});

test('families.json view rows: a row has a prefix or a view, never both; the view is a schema scope; one row per view', (t) => {
  const cases = [
    [{ family: 'core2', prefix: 'CORE', reference: 'kanon/c2.md', view: 'language-agnostic' }, 'a row has either a prefix or a view, never both'],
    [{ family: 'core2', reference: 'kanon/c2.md', view: 'sideways' }, 'view "sideways" is not a scope of kanon/catalog/schema.json'],
    [{ family: 'core2', reference: 'kanon/c2.md', view: 'language-agnostic' }, 'duplicate view "language-agnostic"'],
    [{ family: 'core2', reference: 'kanon/c2.md', view: 'nextjs', extra: 1 }, 'expected { family, reference, view } and nothing else for a view row'],
    [{ family: 'core2', reference: 'kanon/c2.md', view: 7 }, 'expected { family, reference, view } and nothing else for a view row'],
  ];
  for (const [row, message] of cases) {
    const root = makeViewRoot(t, [row]);
    const r = run(root, 'check');
    assert.equal(r.status, 1, JSON.stringify(row));
    assert.ok(r.lines.some((l) => l.startsWith('kanon/catalog/families.json: row 2: ') && l.includes(message)), `${JSON.stringify(row)}\n${r.out}`);
  }
});

test('families.json: the symfony-* families share a prefix and other families do not, and an ID stays unique across their files', (t) => {
  const withRows = (rows) => {
    const root = makeRoot(t);
    writeJson(root, 'kanon/catalog/families.json', [...readJson(root, 'kanon/catalog/families.json'), ...rows]);
    return root;
  };
  const twin = (prefix, family) => {
    const root = withRows([{ family, prefix, reference: `kanon/zz/references/${family}.md` }]);
    const zz = httpApiCatalog(`${prefix}-900`);
    zz.family = family;
    for (const sec of zz.sections) for (const entry of sec.entries) entry.family = family;
    writeJson(root, `kanon/catalog/${family}.json`, zz);
    return root;
  };

  for (const [prefix, family] of [['ORCH', 'zz-twin'], ['ORCH', 'symfony-twin'], ['SYM', 'zz-twin']]) {
    const refused = run(twin(prefix, family), 'check');
    assert.equal(refused.status, 1, `${prefix} ${family}`);
    assert.ok(refused.lines.some((l) => l.includes(`duplicate prefix "${prefix}"`)), refused.out);
  }

  const split = twin('SYM', 'symfony-twin');
  assert.equal(run(split, 'generate').status, 0);
  const ok = run(split, 'check');
  assert.equal(ok.status, 0, ok.out);

  const clash = readJson(split, 'kanon/catalog/symfony-twin.json');
  find(clash, 'SYM-900').entry.id = 'SYM-001';
  writeJson(split, 'kanon/catalog/symfony-twin.json', clash);
  const r = run(split, 'check');
  assert.equal(r.status, 1);
  assert.ok(r.lines.some((l) => l.includes('(SYM-001): duplicate ID, already used by ')), r.out);
});

test('a view row has no catalog file: a file named for it fails check', (t) => {
  const root = makeViewRoot(t);
  assert.equal(run(root, 'generate').status, 0);
  const copy = httpApiCatalog('CORE-001');
  copy.family = 'core';
  for (const sec of copy.sections) for (const entry of sec.entries) entry.family = 'core';
  writeJson(root, 'kanon/catalog/core.json', copy);
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.ok(r.lines.some((l) => l.includes('kanon/catalog/core.json: family "core" is a scope view') && l.includes('has no catalog file')), r.out);
});

test('the prefix check still passes for the entries of a view: they keep their source family and prefix', (t) => {
  const root = makeViewRoot(t);
  assert.equal(run(root, 'generate').status, 0);
  const cat = readJson(root, 'kanon/catalog/http-api.json');
  find(cat, 'HTTP-002').entry.id = 'CORE-002';
  writeJson(root, 'kanon/catalog/http-api.json', cat);
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  assert.ok(r.lines.some((l) => l.includes('(CORE-002)') && l.includes('ID must start with "HTTP-" for family http-api')), r.out);
});

test('notes, section intros and numbered lists render as expected (other shapes)', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-shapes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'kanon', 'catalog'), { recursive: true });
  cpSync(
    path.join(repoRoot, 'kanon', 'catalog', 'schema.json'),
    path.join(root, 'kanon', 'catalog', 'schema.json')
  );
  writeJson(root, 'kanon/catalog/families.json', [
    { family: 'shapes', prefix: 'SHP', reference: 'kanon/shapes/references/shapes.md' },
  ]);
  cpSync(path.join(fixtures, 'shapes.json'), path.join(root, 'kanon', 'catalog', 'shapes.json'));
  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  assert.equal(
    read(root, 'kanon/shapes/references/shapes.md'),
    readFileSync(path.join(fixtures, 'shapes.expected.md'), 'utf8')
  );
  assert.equal(run(root, 'check').status, 0);
});

test('every generated reference starts with the header naming its catalog file and the generate command', () => {
  const rows = readJson(repoRoot, 'kanon/catalog/families.json');
  for (const row of rows) {
    if (row.view !== undefined) {
      const viewLines = read(repoRoot, row.reference).split('\n');
      assert.equal(viewLines[0], `<!-- Generated from the active "${row.view}" entries of kanon/catalog in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->`, row.reference);
      assert.equal(viewLines[1], '', row.reference);
      assert.match(viewLines[2], /^# /, row.reference);
      continue;
    }
    if (row.shared || !existsSync(path.join(repoRoot, 'kanon', 'catalog', `${row.family}.json`))) continue;
    const lines = read(repoRoot, row.reference).split('\n');
    // A family with `paths` starts with its frontmatter, which ends at the second `---`; the header follows it.
    const at = readJson(repoRoot, `kanon/catalog/${row.family}.json`).paths ? lines.indexOf('---', 1) + 2 : 0;
    const files = [row.family, ...(row.include ?? [])];
    assert.equal(lines[at], headerFor(row.family).replace(/ from kanon\/catalog\/[^ ]+\.json in /, ` from ${files.map((f) => `kanon/catalog/${f}.json`).join(' and ')} in `), row.reference);
    assert.equal(lines[at + 1], '', row.reference);
    assert.match(lines[at + 2], /^# /, row.reference);
  }
});

test('a reference with its header line removed fails check and names the reference', (t) => {
  const root = makeRoot(t);
  const lines = read(root, ORCH_REF).split('\n');
  writeFileSync(path.join(root, ORCH_REF), lines.slice(1).join('\n'));
  const r = run(root, 'check');
  assert.equal(r.status, 1, r.out);
  assert.ok(r.lines.some((l) => l.startsWith(`${ORCH_REF}: line 1`)), r.out);
});

test('duplicate_of naming an ID that is not in the catalog fails and names the file, the entry and the target', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  const { s, e, entry } = find(cat, 'ORCH-005');
  entry.duplicate_of = 'ORCH-999';
  writeJson(root, ORCH_JSON, cat);
  const r = run(root, 'check');
  assert.equal(r.status, 1, r.out);
  // The reference is checked too, and the catalog now holds a duplicate_of that its Duplicate of line lacks: a second line.
  assert.equal(r.lines.length, 2, r.out);
  assert.ok(r.lines[1].startsWith(ORCH_REF), r.out);
  const mine = r.lines.filter((l) => l.startsWith(ORCH_JSON));
  assert.equal(mine.length, 1, r.out);
  assert.ok(mine[0].startsWith(`${ORCH_JSON}: sections[${s}].entries[${e}] (ORCH-005)`), r.out);
  assert.ok(mine[0].includes('ORCH-999'), r.out);
});

test('duplicate_of naming the entry itself fails', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  const { s, e, entry } = find(cat, 'ORCH-005');
  entry.duplicate_of = 'ORCH-005';
  writeJson(root, ORCH_JSON, cat);
  const r = run(root, 'check');
  assert.equal(r.status, 1, r.out);
  // The reference is checked too, and the catalog now holds a duplicate_of that its Duplicate of line lacks: a second line.
  assert.equal(r.lines.length, 2, r.out);
  assert.ok(r.lines[1].startsWith(ORCH_REF), r.out);
  const mine = r.lines.filter((l) => l.startsWith(ORCH_JSON));
  assert.equal(mine.length, 1, r.out);
  assert.ok(mine[0].startsWith(`${ORCH_JSON}: sections[${s}].entries[${e}] (ORCH-005)`), r.out);
  assert.ok(mine[0].includes('own ID'), r.out);
});

test('duplicate_of naming an entry in another family file passes', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  find(cat, 'ORCH-005').entry.duplicate_of = 'AUTH-006';
  writeJson(root, ORCH_JSON, cat);
  run(root, 'generate');
  const r = run(root, 'check');
  assert.equal(r.status, 0, r.out);
});

const PROV = {
  url: 'https://symfony.com/doc/current/rate_limiter.html',
  quote: 'Symfony uses the token bucket algorithm',
  package: 'symfony/rate-limiter 8.1+',
};

test('an entry with a valid provenance item passes check', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  find(cat, 'ORCH-005').entry.provenance = [PROV];
  writeJson(root, ORCH_JSON, cat);
  const r = run(root, 'check');
  assert.equal(r.status, 0, r.out);
});

test('a provenance item missing package, or with an extra key, fails and names the entry', (t) => {
  for (const bad of [{ url: PROV.url, quote: PROV.quote }, { ...PROV, note: 'x' }, { ...PROV, url: 'not a url' }]) {
    const root = makeRoot(t);
    const cat = readJson(root, ORCH_JSON);
    const { s, e, entry } = find(cat, 'ORCH-005');
    entry.provenance = [bad];
    writeJson(root, ORCH_JSON, cat);
    const r = run(root, 'check');
    assert.equal(r.status, 1, r.out);
    assert.ok(r.lines[0].startsWith(`${ORCH_JSON}: sections[${s}].entries[${e}] (ORCH-005)`), r.out);
    assert.ok(r.lines[0].includes('provenance'), r.out);
  }
});

test('a provenance item is not rendered into the reference, even with render_notes on', () => {
  const cat = readJson(repoRoot, 'kanon/catalog/tooling.json');
  assert.equal(cat.render_notes, true);
  const before = render(cat).text;
  const entry = cat.sections.flatMap((sec) => sec.entries).find((x) => x.id);
  entry.provenance = [PROV];
  const after = render(cat).text;
  assert.equal(after, before);
  assert.ok(!after.includes(PROV.quote));
});

test('audit fixture: the expected IDs are active rules and the diff holds the violation', () => {
  const dir = path.join(fixtures, 'audit');
  const expected = JSON.parse(readFileSync(path.join(dir, 'expected.json'), 'utf8'));
  assert.ok(expected.must_report.length > 0);
  const active = new Map();
  for (const name of readdirSync(path.join(repoRoot, 'kanon', 'catalog'))) {
    if (!name.endsWith('.json') || name === 'schema.json' || name === 'families.json') continue;
    const cat = readJson(repoRoot, `kanon/catalog/${name}`);
    for (const sec of cat.sections) for (const entry of sec.entries) if (entry.id) active.set(entry.id, entry.status);
  }
  for (const id of expected.must_report) assert.equal(active.get(id), 'active', `${id} is not an active rule`);
  const diff = readFileSync(path.join(dir, expected.diff), 'utf8');
  assert.ok(diff.includes('Log::'));
});

test('audit fixture: the diff applies with git apply in an empty repo and adds every line', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const diffFile = path.join(fixtures, 'audit', 'violation.diff');
  git(dir, 'init', '-q');
  git(dir, 'apply', diffFile);
  const file = path.join(dir, 'app/Modules/Billing/Features/RenewSubscription/RenewSubscriptionHandler.php');
  assert.ok(existsSync(file));
  // A hunk header with the wrong count makes git apply drop lines without failing.
  const added = readFileSync(diffFile, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1));
  assert.equal(readFileSync(file, 'utf8'), added.join('\n') + '\n');
});

// ---- Next.js families: paths, render_notes and the new entry fields (#259) ----------------------

const notesCatalog = (extra = {}) => ({
  family: 'zz-notes',
  title: 'Notes',
  paths: ['package.json', "it's/**"],
  intro: ['Intro.'],
  sections: [
    {
      heading: 'Rules',
      intro: [],
      list: 'bullet',
      entries: [
        {
          id: 'ZZN-001',
          family: 'zz-notes',
          scope: 'nextjs',
          keyword: 'SHOULD',
          title: 'A title.',
          rule: 'Do the thing. **SHOULD**.',
          items: ['first item'],
          condition: 'when it applies',
          why: 'because',
          checks: [
            { tool: 'Oxlint', coverage: 'rule one', status: 'draft' },
            { tool: 'tsc', coverage: 'rule two', status: 'draft' },
          ],
          sources: ['Source A https://example.com/a', 'https://example.com/b'],
          from: 'C1',
          tags: ['cloudflare', 'edge'],
          status: 'active',
        },
        {
          id: 'ZZN-002',
          family: 'zz-notes',
          scope: 'nextjs',
          keyword: 'MAY',
          rule: 'No title. **MAY**.',
          why: 'only why',
          status: 'active',
        },
        {
          id: 'ZZN-003',
          family: 'zz-notes',
          scope: 'nextjs',
          keyword: 'MUST',
          title: 'Retired.',
          rule: 'Retired rule. **MUST**.',
          why: 'gone',
          from: 'C3',
          status: 'deprecated',
        },
      ],
    },
  ],
  ...extra,
});

function notesRoot(t, catalog) {
  const root = makeRoot(t);
  writeJson(root, 'kanon/catalog/zz-notes.json', catalog);
  const rows = readJson(root, 'kanon/catalog/families.json');
  rows.push({ family: 'zz-notes', prefix: 'ZZN', reference: 'kanon/zz/references/add-ons/zz-notes.md' });
  writeJson(root, 'kanon/catalog/families.json', rows);
  return root;
}

test('render_notes: frontmatter first, a titled rule line, then items, then the notes in order', (t) => {
  const root = notesRoot(t, notesCatalog({ render_notes: true }));
  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  assert.equal(
    read(root, 'kanon/zz/references/add-ons/zz-notes.md'),
    [
      '---',
      'paths:',
      "  - 'package.json'",
      "  - 'it''s/**'",
      '---',
      '',
      headerFor('zz-notes'),
      '',
      '# Notes',
      '',
      'Intro.',
      '',
      '## Rules',
      '',
      '- `ZZN-001` **A title.** Do the thing. **SHOULD**.',
      '  - first item',
      '  - Condition: when it applies',
      '  - Why: because',
      '  - Check: rule one',
      '  - Check: rule two',
      '  - Source: Source A https://example.com/a',
      '  - Source: https://example.com/b',
      '  - From: C1',
      '  - Tags: cloudflare, edge',
      '- `ZZN-002` No title. **MAY**.',
      '  - Why: only why',
      '',
    ].join('\n')
  );
  assert.equal(run(root, 'check').status, 0);
});

test('without render_notes a family renders no sub-bullets for condition, why, checks, sources, from or tags', (t) => {
  const root = notesRoot(t, notesCatalog());
  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  const text = read(root, 'kanon/zz/references/add-ons/zz-notes.md');
  assert.match(text, /^---\npaths:\n/);
  assert.ok(text.includes('- `ZZN-001` **A title.** Do the thing. **SHOULD**.\n  - first item\n- `ZZN-002`'));
  for (const label of ['Condition:', 'Why:', 'Check:', 'Source:', 'From:', 'Tags:']) assert.ok(!text.includes(label), label);
  assert.equal(run(root, 'check').status, 0);
});

test('a deprecated entry in a render_notes family is not rendered and passes check', (t) => {
  const root = notesRoot(t, notesCatalog({ render_notes: true }));
  assert.equal(run(root, 'generate').status, 0);
  const text = read(root, 'kanon/zz/references/add-ons/zz-notes.md');
  assert.ok(!text.includes('ZZN-003') && !text.includes('Retired'));
  const r = run(root, 'check');
  assert.equal(r.status, 0, r.out);
});

test('the schema validates paths, render_notes, title, condition, from and tags', (t) => {
  const bad = notesCatalog({ render_notes: 'yes', paths: [''] });
  const entry = bad.sections[0].entries[0];
  Object.assign(entry, { title: 5, condition: 'a\nb', from: 7, tags: [''] });
  const root = notesRoot(t, bad);
  const r = run(root, 'check');
  assert.equal(r.status, 1);
  for (const needle of ['render_notes', 'paths[0]', 'title', 'condition', 'from', 'tags[0]']) {
    assert.ok(r.lines.some((l) => l.includes('zz-notes.json') && l.includes(needle)), `${needle}: ${r.out}`);
  }
});

test('the tooling family: 12 active TOOLING-001..012, 4 checks that match the base Check lines, draft unless kanon-compile proved them, scope nextjs', () => {
  const cat = readJson(repoRoot, 'kanon/catalog/tooling.json');
  const entries = cat.sections.flatMap((s) => s.entries).filter((e) => 'id' in e);
  assert.deepEqual(
    entries.map((e) => e.id),
    Array.from({ length: 12 }, (_, i) => `TOOLING-${String(i + 1).padStart(3, '0')}`)
  );
  assert.ok(entries.every((e) => e.status === 'active' && e.family === 'tooling'));
  const base = readFileSync(path.join(fixtures, 'tooling.base.md'), 'utf8');
  const baseIds = [...base.matchAll(/^- \*\*(TOOLING-\d{3})\./gm)].map((m) => m[1]);
  assert.deepEqual(entries.map((e) => e.id), baseIds);
  const baseChecks = [...base.matchAll(/^ {2}- Check: (.*)$/gm)].map((m) => m[1]);
  const checks = entries.flatMap((e) => (e.checks ?? []).map((c) => ({ id: e.id, ...c })));
  assert.deepEqual(checks.map((c) => c.coverage), baseChecks);
  // A check is draft until kanon-compile proves it on examples (TOOLING-010), and then it is verified.
  const withExamples = new Set(entries.filter((e) => e.examples).map((e) => e.id));
  assert.ok(checks.every((c) => (withExamples.has(c.id) ? c.status === 'verified' : c.status === 'draft')));
  const baseWith = new Set(
    base.split(/^- \*\*/m).filter((b) => /\n {2}- Check: /.test(b)).map((b) => b.slice(0, 11))
  );
  assert.deepEqual([...new Set(checks.map((c) => c.id))], [...baseWith]);
  assert.ok(entries.every((e) => e.scope === 'nextjs' || e.scope === 'language-agnostic'));
  assert.equal(cat.render_notes, true);
  assert.deepEqual(readFileSync(path.join(repoRoot, 'kanon/nextjs-kanon/references/tooling.md'), 'utf8').split('\n').slice(0, 3), ['---', 'paths:', "  - 'package.json'"]);
});

// ---- tables, heading-less sections, deprecated keyword skip, index.md ID map (#260) -------------

test('a table renders after the rule line, blank-line separated, indented, before the items', (t) => {
  const cat = notesCatalog({ render_notes: true });
  cat.sections[0].entries[0].table = ['| A | B |', '| - | - |', '| 1 | 2 |'];
  const root = notesRoot(t, cat);
  assert.equal(run(root, 'generate').status, 0);
  const text = read(root, 'kanon/zz/references/add-ons/zz-notes.md');
  assert.ok(
    text.includes(
      '- `ZZN-001` **A title.** Do the thing. **SHOULD**.\n\n  | A | B |\n  | - | - |\n  | 1 | 2 |\n\n  - first item\n  - Condition:'
    ),
    text
  );
  assert.equal(run(root, 'check').status, 0);
});

test('a table on an entry with no sub-bullets leaves no trailing blank line inside the list', (t) => {
  const cat = notesCatalog({ render_notes: true });
  const [, second] = cat.sections[0].entries;
  delete second.why;
  second.table = ['| A |', '| - |'];
  const root = notesRoot(t, cat);
  assert.equal(run(root, 'generate').status, 0);
  const text = read(root, 'kanon/zz/references/add-ons/zz-notes.md');
  assert.ok(text.endsWith('- `ZZN-002` No title. **MAY**.\n\n  | A |\n  | - |\n'), text);
});

test('a section without a heading renders no "## " line', (t) => {
  const cat = notesCatalog({ render_notes: true });
  delete cat.sections[0].heading;
  const root = notesRoot(t, cat);
  assert.equal(run(root, 'generate').status, 0, 'generate');
  const text = read(root, 'kanon/zz/references/add-ons/zz-notes.md');
  assert.ok(!text.includes('## '), text);
  assert.ok(text.includes('Intro.\n\n- `ZZN-001`'), text);
  assert.equal(run(root, 'check').status, 0);
});

test('the schema rejects a table that is not an array of lines', (t) => {
  const cat = notesCatalog({ render_notes: true });
  cat.sections[0].entries[0].table = 'not an array';
  const r = run(notesRoot(t, cat), 'check');
  assert.equal(r.status, 1);
  assert.ok(r.lines.some((l) => l.includes('zz-notes.json') && l.includes('table')), r.out);
});

test('check skips the first-bold-keyword rule for a deprecated entry but not for an active one', (t) => {
  const cat = notesCatalog({ render_notes: true });
  const [, , retired] = cat.sections[0].entries;
  retired.rule = 'Reserved and unused, no bold keyword here.';
  retired.keyword = 'MAY';
  const root = notesRoot(t, cat);
  assert.equal(run(root, 'generate').status, 0);
  const ok = run(root, 'check');
  assert.equal(ok.status, 0, ok.out);
  retired.status = 'active';
  writeJson(root, 'kanon/catalog/zz-notes.json', cat);
  const bad = run(root, 'check');
  assert.equal(bad.status, 1);
  assert.ok(bad.lines.some((l) => l.includes('ZZN-003') && l.includes('no bold keyword')), bad.out);
});

test('index.md ID map and the Next.js catalog list the same IDs; CF-020 is deprecated', () => {
  const index = readFileSync(path.join(repoRoot, 'kanon/nextjs-kanon/references/index.md'), 'utf8');
  const mapText = index.slice(index.indexOf('## Id map'));
  const mapIds = [...mapText.matchAll(/^\| ([A-Z]+-\d{3}) \|/gm)].map((m) => m[1]);
  assert.equal(new Set(mapIds).size, mapIds.length, 'duplicate row in the ID map');
  const rows = readJson(repoRoot, 'kanon/catalog/families.json').filter((r) =>
    r.reference?.startsWith('kanon/nextjs-kanon/references/')
  );
  assert.equal(rows.length, 18);
  const catalog = new Map();
  for (const row of rows) {
    const cat = readJson(repoRoot, `kanon/catalog/${row.family}.json`);
    for (const sec of cat.sections) for (const e of sec.entries) if ('id' in e) catalog.set(e.id, e.status);
  }
  assert.deepEqual(
    mapIds.filter((id) => !catalog.has(id)),
    [],
    'ID in the map but not in the catalog'
  );
  assert.deepEqual(
    [...catalog.keys()].filter((id) => !mapIds.includes(id)),
    [],
    'catalog ID missing from the map'
  );
  assert.equal(catalog.get('CF-020'), 'deprecated');
  assert.equal(mapIds.length, 328);
});

// ---- shared families: one entry written into several references ------------------------------

// A temp root with schema.json and three families: two skills (AAA, BBB) and a shared family (SHR). BBB includes SHR,
// AAA includes it too unless `aaaIncludes` is false.
function sharedRoot(t, { aaaIncludes = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-shared-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'kanon', 'catalog'), { recursive: true });
  cpSync(path.join(repoRoot, 'kanon', 'catalog', 'schema.json'), path.join(root, 'kanon', 'catalog', 'schema.json'));
  writeJson(root, 'kanon/catalog/families.json', [
    { family: 'aaa', prefix: 'AAA', reference: 'kanon/a/references/aaa.md', ...(aaaIncludes ? { include: ['shr'] } : {}) },
    { family: 'bbb', prefix: 'BBB', reference: 'kanon/b/references/bbb.md', include: ['shr'] },
    { family: 'shr', prefix: 'SHR', shared: true },
  ]);
  const entry = (id, family, text, extra = {}) => ({ id, family, scope: 'php-runtime', keyword: 'MUST', rule: `**MUST** ${text}.`, status: 'active', ...extra });
  const family = (name, title, entries) => ({ family: name, title, intro: [`Intro of ${name}.`], sections: [{ heading: 'Rules', intro: [], list: 'bullet', entries }] });
  writeJson(root, 'kanon/catalog/aaa.json', family('aaa', 'Family A', [entry('AAA-001', 'aaa', 'own rule of a')]));
  writeJson(root, 'kanon/catalog/bbb.json', family('bbb', 'Family B', [entry('BBB-001', 'bbb', 'own rule of b')]));
  writeJson(root, 'kanon/catalog/shr.json', family('shr', 'Shared rules', [
    entry('SHR-001', 'shr', 'restart the worker', { detect: { paths: ['Caddyfile'] } }),
    entry('SHR-002', 'shr', 'a candidate stays out', { status: 'candidate' }),
  ]));
  return root;
}

test('shared family: an entry is written into the reference of each family that includes it, a candidate is not', (t) => {
  const root = sharedRoot(t);
  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  const a = read(root, 'kanon/a/references/aaa.md');
  const b = read(root, 'kanon/b/references/bbb.md');
  for (const text of [a, b]) {
    assert.match(text, /`SHR-001` \*\*MUST\*\* restart the worker\./);
    assert.ok(!text.includes('SHR-002'));
    assert.ok(text.includes('## Shared rules\n\nIntro of shr.\n\n### Rules\n'), text);
  }
  assert.match(a, /`AAA-001`/);
  assert.ok(!a.includes('BBB-001'));
  assert.ok(a.startsWith('<!-- Generated from kanon/catalog/aaa.json and kanon/catalog/shr.json in '), a);
  assert.ok(!existsSync(path.join(root, 'kanon', 'catalog', 'shr.md')));
  assert.equal(run(root, 'check').status, 0);
});

test('shared family: detect.json lists a shared entry once for each including family', (t) => {
  const root = sharedRoot(t);
  assert.equal(run(root, 'generate').status, 0);
  const rules = readJson(root, DETECT).rules.filter((r) => r.id === 'SHR-001');
  assert.deepEqual(rules.map((r) => r.family), ['aaa', 'bbb']);
  assert.deepEqual(rules[0].paths, ['Caddyfile']);
  const solo = sharedRoot(t, { aaaIncludes: false });
  assert.equal(run(solo, 'generate').status, 0);
  assert.deepEqual(readJson(solo, DETECT).rules.filter((r) => r.id === 'SHR-001').map((r) => r.family), ['bbb']);
});

test('shared family: editing the shared entry fails check in every including reference', (t) => {
  const root = sharedRoot(t);
  assert.equal(run(root, 'generate').status, 0);
  const cat = readJson(root, 'kanon/catalog/shr.json');
  cat.sections[0].entries[0].rule = '**MUST** restart the worker twice.';
  writeJson(root, 'kanon/catalog/shr.json', cat);
  const r = run(root, 'check');
  assert.equal(r.status, 1, r.out);
  for (const ref of ['kanon/a/references/aaa.md', 'kanon/b/references/bbb.md']) {
    assert.ok(r.lines.some((l) => l.startsWith(`${ref}: line `) && l.includes('(SHR-001)')), r.out);
  }
});

test('shared family: bad rows are named (include of a non-shared family, shared row with a reference, repeated include)', (t) => {
  const cases = [
    [(rows) => { rows[0].include = ['bbb']; }, 'include "bbb" is not a shared family'],
    [(rows) => { rows[0].include = ['shr', 'shr']; }, 'include "shr" is not a shared family'],
    [(rows) => { rows[2].reference = 'kanon/x.md'; }, 'row 2: expected { family, prefix (A-Z), shared: true }'],
    [(rows) => { rows[0].include = []; }, 'row 0: expected { family, prefix (A-Z), reference } and nothing else, or with include'],
  ];
  for (const [edit, message] of cases) {
    const root = sharedRoot(t);
    const rows = readJson(root, 'kanon/catalog/families.json');
    edit(rows);
    writeJson(root, 'kanon/catalog/families.json', rows);
    const r = run(root, 'check');
    assert.equal(r.status, 1, r.out);
    assert.ok(r.lines.some((l) => l.includes(message)), `${message}\n${r.out}`);
  }
});

test('the php-runtime scope is in the schema', () => {
  assert.ok(readJson(repoRoot, 'kanon/catalog/schema.json').$defs.entry.properties.scope.enum.includes('php-runtime'));
});

// ---- the database families: sql-migrations is shared by the two engine families --------------

const DB_FAMILIES = ['sql-migrations', 'mysql-migrations', 'postgresql-migrations'];
const MYSQL_REF = 'kanon/mysql-kanon/references/mysql-migrations.md';
const PGSQL_REF = 'kanon/postgresql-kanon/references/postgresql-migrations.md';

const sqlEntry = (id, family, status = 'active') => ({ id, family, scope: 'sql', keyword: 'MUST', rule: 'A planted rule **MUST** show.', why: 'A planted reason.', status });

test('database families: an active SQL entry in the real catalog appears once in each engine reference and in no other', (t) => {
  const root = makeRoot(t);
  const file = 'kanon/catalog/sql-migrations.json';
  const catalog = readJson(root, file);
  catalog.sections[0].entries.push(sqlEntry('SQL-901', 'sql-migrations'));
  writeJson(root, file, catalog);
  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);

  const found = readJson(root, 'kanon/catalog/families.json')
    .filter((row) => row.reference !== undefined)
    .flatMap((row) => idsIn(read(root, row.reference)).filter((id) => id === 'SQL-901').map(() => row.reference));
  assert.deepEqual(found.sort(), [MYSQL_REF, PGSQL_REF]);
  for (const ref of [MYSQL_REF, PGSQL_REF]) assert.match(read(root, ref), /^  - Why: A planted reason\.$/m, ref);
  assert.deepEqual(
    readJson(root, DETECT).rules.filter((r) => r.id === 'SQL-901').map((r) => r.family),
    ['mysql-migrations', 'postgresql-migrations']
  );
  const checked = run(root, 'check');
  assert.equal(checked.status, 0, checked.out);
});

test('database families: no entry is active and the generated files hold no rule line', () => {
  for (const family of DB_FAMILIES) {
    const entries = readJson(repoRoot, `kanon/catalog/${family}.json`).sections.flatMap((s) => s.entries);
    assert.deepEqual(entries.filter((e) => e.status === 'active').map((e) => e.id), [], family);
  }
  for (const ref of [MYSQL_REF, PGSQL_REF]) assert.deepEqual(idsIn(read(repoRoot, ref)), [], ref);
});

test('database families: SQL, MYSQL and PGSQL may be shared by families with the matching name, and by no other', (t) => {
  const withFamily = (row) => {
    const root = makeRoot(t);
    const rows = readJson(root, 'kanon/catalog/families.json');
    writeJson(root, 'kanon/catalog/families.json', [...rows, row]);
    writeJson(root, `kanon/catalog/${row.family}.json`, {
      family: row.family,
      title: 'Later family',
      intro: [],
      sections: [{ heading: 'Rules', intro: [], list: 'bullet', entries: [sqlEntry(`${row.prefix}-900`, row.family)] }],
    });
    return root;
  };
  const shared = (family, prefix) => ({ family, prefix, shared: true });
  const engine = (family, prefix) => ({ family, prefix, reference: `kanon/zz/references/${family}.md`, include: ['sql-migrations'] });

  for (const row of [shared('sql-queries', 'SQL'), engine('mysql-queries', 'MYSQL'), engine('postgresql-queries', 'PGSQL')]) {
    const root = withFamily(row);
    const gen = run(root, 'generate');
    assert.equal(gen.status, 0, gen.out);
    const ok = run(root, 'check');
    assert.equal(ok.status, 0, ok.out);
  }
  for (const row of [shared('queries', 'SQL'), shared('mysql-queries', 'SQL'), engine('sql-queries', 'MYSQL'), engine('pgsql-queries', 'PGSQL')]) {
    const refused = run(withFamily(row), 'check');
    assert.equal(refused.status, 1, row.family);
    assert.ok(refused.lines.some((l) => l.includes(`duplicate prefix "${row.prefix}"`)), refused.out);
  }
});

test('mysql-kanon and postgresql-kanon carry the same overlap table, and every ID in it is a rule of a reference file', () => {
  const overlap = (skill) => read(repoRoot, `kanon/${skill}/SKILL.md`).match(/^## Overlap with existing rules\n[\s\S]*?(?=^## )/m)?.[0];
  const table = overlap('mysql-kanon');
  assert.ok(table, 'mysql-kanon has the section');
  assert.equal(overlap('postgresql-kanon'), table);

  const named = new Set(table.match(/\b[A-Z]+-\d{3}\b/g));
  assert.ok(named.size > 0);
  const known = new Set();
  for (const skill of ['php-kanon', 'laravel-kanon', 'symfony-kanon', 'node-kanon', 'nestjs-kanon']) {
    const dir = `kanon/${skill}/references`;
    for (const name of readdirSync(path.join(repoRoot, dir))) if (name.endsWith('.md')) idsIn(read(repoRoot, `${dir}/${name}`)).forEach((id) => known.add(id));
  }
  assert.deepEqual([...named].filter((id) => !known.has(id)), []);
});

// ---- the runtime families: several shared families use the prefix RUN ------------------------

const runtimeEntry = (id, family) => ({ id, family, scope: 'php-runtime', keyword: 'MUST', rule: `**MUST** planted rule ${id}.`, status: 'active' });
const runtimeCatalog = (family, entries) => ({ family, title: `Title of ${family}`, intro: [], sections: [{ heading: 'Rules', intro: [], list: 'bullet', entries }] });
const runtimeShared = (family) => ({ family, prefix: 'RUN', shared: true });
// Adds rows to families.json and writes one catalog file for each, with the given IDs.
const plantRuntime = (root, planted) => {
  const rows = readJson(root, 'kanon/catalog/families.json');
  writeJson(root, 'kanon/catalog/families.json', [...rows, ...planted.map(([row]) => row)]);
  for (const [row, ...ids] of planted) {
    writeJson(root, `kanon/catalog/${row.family}.json`, runtimeCatalog(row.family, ids.map((id) => runtimeEntry(id, row.family))));
  }
};

test('runtime families: RUN may be shared by the runtime-* shared families, and by no family with another name', (t) => {
  const withRows = (planted) => {
    const root = makeRoot(t);
    plantRuntime(root, planted);
    return root;
  };
  const one = [runtimeShared('runtime-zz-one'), 'RUN-901'];

  const shared = withRows([one, [runtimeShared('runtime-zz-two'), 'RUN-902']]);
  const gen = run(shared, 'generate');
  assert.equal(gen.status, 0, gen.out);
  const ok = run(shared, 'check');
  assert.equal(ok.status, 0, ok.out);

  for (const family of ['zz-queues', 'zz-runtime-queues', 'runtimezz']) {
    const other = [runtimeShared(family), 'RUN-903'];
    for (const planted of [[one, other], [other, one]]) {
      const refused = run(withRows(planted), 'check');
      assert.equal(refused.status, 1, family);
      assert.ok(refused.lines.some((l) => l.includes('duplicate prefix "RUN"')), refused.out);
    }
  }
});

test('runtime families: each skill family gets the runtime families it includes, in the order of include', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-runtime-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'kanon', 'catalog'), { recursive: true });
  cpSync(path.join(repoRoot, 'kanon', 'catalog', 'schema.json'), path.join(root, 'kanon', 'catalog', 'schema.json'));
  writeJson(root, 'kanon/catalog/families.json', []);
  const skill = (family, prefix, include) => ({ family, prefix, reference: `kanon/zz/references/${family}.md`, include });
  plantRuntime(root, [
    [skill('one', 'ONE', ['runtime-bb', 'runtime-aa']), 'ONE-001'],
    [skill('two', 'TWO', ['runtime-aa']), 'TWO-001'],
    [runtimeShared('runtime-aa'), 'RUN-001'],
    [runtimeShared('runtime-bb'), 'RUN-002'],
  ]);

  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  const first = read(root, 'kanon/zz/references/one.md');
  const second = read(root, 'kanon/zz/references/two.md');
  assert.deepEqual(idsIn(first), ['ONE-001', 'RUN-002', 'RUN-001']);
  assert.deepEqual(idsIn(second), ['TWO-001', 'RUN-001']);
  assert.ok(first.indexOf('## Title of runtime-bb') < first.indexOf('## Title of runtime-aa'), first);
  assert.ok(!second.includes('runtime-bb'), second);
  const header = first.split('\n')[0];
  for (const family of ['one', 'runtime-aa', 'runtime-bb']) assert.ok(header.includes(`kanon/catalog/${family}.json`), header);
  const carriers = (id) => readJson(root, DETECT).rules.filter((r) => r.id === id).map((r) => r.family);
  assert.deepEqual(carriers('RUN-001'), ['one', 'two']);
  assert.deepEqual(carriers('RUN-002'), ['one']);
  const checked = run(root, 'check');
  assert.equal(checked.status, 0, checked.out);
});

test('runtime families: an entry that moves between runtime families keeps its ID, and deleting it fails check --base', (t) => {
  const from = 'kanon/catalog/runtime-zz-from.json';
  const to = 'kanon/catalog/runtime-zz-to.json';
  const dir = makeRepo(t);
  plantRuntime(dir, [
    [runtimeShared('runtime-zz-from'), 'RUN-901', 'RUN-902'],
    [runtimeShared('runtime-zz-to'), 'RUN-903'],
  ]);
  const gen = run(dir, 'generate');
  assert.equal(gen.status, 0, gen.out);
  const base = commit(dir, 'base');

  const source = readJson(dir, from);
  const { sec, e } = find(source, 'RUN-902');
  const [entry] = sec.entries.splice(e, 1);
  writeJson(dir, from, source);
  const target = readJson(dir, to);
  target.sections[0].entries.push({ ...entry, family: 'runtime-zz-to' });
  writeJson(dir, to, target);
  assert.equal(run(dir, 'generate').status, 0);
  const moved = run(dir, 'check', '--base', base);
  assert.equal(moved.status, 0, moved.out);

  target.sections[0].entries.pop();
  writeJson(dir, to, target);
  assert.equal(run(dir, 'generate').status, 0);
  assert.equal(run(dir, 'check').status, 0, 'without --base the removal is not a problem');
  const deleted = run(dir, 'check', '--base', base);
  assert.equal(deleted.status, 1, deleted.out);
  assert.equal(deleted.lines.length, 1, deleted.out);
  assert.ok(deleted.lines[0].includes('RUN-902') && deleted.lines[0].includes(from), deleted.out);
});

test('runtime families: the Octane on Swoole files hold candidates with a source, and only an active rule reaches the reference', (t) => {
  const reference = 'kanon/laravel-octane-swoole-kanon/references/octane-swoole.md';
  const shared = ['runtime-octane', 'runtime-octane-cli', 'runtime-server'];
  const fileOf = (family) => `kanon/catalog/${family}.json`;
  const entriesOf = (family) => readJson(repoRoot, fileOf(family)).sections.flatMap((s) => s.entries).filter((e) => e.id);
  const numbers = (entries) => entries.map((e) => Number(e.id.split('-')[1]));
  const upTo = (n) => Array.from({ length: n }, (_, i) => i + 1);

  for (const [family, prefix] of [['octane-swoole', 'OSW'], ...shared.map((name) => [name, 'RUN'])]) {
    const entries = entriesOf(family);
    assert.ok(entries.length > 0, family);
    for (const e of entries) {
      assert.equal(e.status, 'candidate', e.id);
      assert.equal(e.scope, 'php-runtime', e.id);
      assert.ok(e.id.startsWith(`${prefix}-`), e.id);
      assert.ok(e.provenance?.[0]?.url.startsWith('https://'), e.id);
      assert.ok(!('sources' in e), e.id);
    }
  }
  assert.deepEqual(numbers(entriesOf('octane-swoole')), upTo(11));
  assert.deepEqual(numbers(shared.flatMap(entriesOf)), upTo(17));

  const root = makeRoot(t);
  shared.forEach((family, i) => {
    const catalog = readJson(root, fileOf(family));
    catalog.sections[0].entries.push(runtimeEntry(`RUN-90${i + 1}`, family));
    writeJson(root, fileOf(family), catalog);
  });
  const gen = run(root, 'generate');
  assert.equal(gen.status, 0, gen.out);
  assert.deepEqual(idsIn(read(root, reference)), ['RUN-901', 'RUN-902', 'RUN-903']);

  assert.deepEqual(idsIn(read(repoRoot, reference)), []);
});

// ---- duplicate_of in the references (#576) ----

test('duplicate_of is written as a Duplicate of sub-bullet under its rule, in a family with and without render_notes and in a view', () => {
  const orch = readJson(repoRoot, ORCH_JSON);
  assert.equal(orch.render_notes, undefined);
  const lines = render(orch).text.split('\n');
  const at = lines.findIndex((l) => l.startsWith('- `ORCH-006`'));
  assert.ok(at > 0);
  const block = [];
  for (let i = at + 1; i < lines.length && lines[i].startsWith('  '); i += 1) block.push(lines[i]);
  assert.deepEqual(block.filter((l) => l.includes('Duplicate of')), ['  - Duplicate of: `MD-030`']);
  assert.equal(lines.filter((l) => l.includes('Duplicate of:')).length, 2, 'ORCH-006 and ORCH-024');

  const noted = readJson(repoRoot, 'kanon/catalog/access-and-security.json');
  assert.equal(noted.render_notes, true);
  const { entry } = find(noted, 'ACCESS-001');
  entry.duplicate_of = 'ACCESS-002';
  const text = render(noted).text.split('\n');
  const rule = text.findIndex((l) => l.startsWith('- `ACCESS-001`'));
  const sub = text.slice(rule + 1, text.findIndex((l, i) => i > rule && l.startsWith('- ')));
  assert.ok(sub.includes('  - Duplicate of: `ACCESS-002`'), sub.join('\n'));
  assert.ok(sub.some((l) => l.startsWith('  - Condition: ') || l.startsWith('  - Why: ') || l.startsWith('  - Source: ') || l.startsWith('  - Check: ')), 'the notes stay');

  const agnostic = readJson(repoRoot, 'kanon/catalog/php-core.json');
  const viewed = agnostic.sections.flatMap((s) => s.entries).find((e) => e.id !== undefined && e.status === 'active' && e.scope === 'language-agnostic');
  assert.ok(viewed, 'php-core holds an entry of the language-agnostic view');
  viewed.duplicate_of = 'PHP-001';
  const row = readJson(repoRoot, 'kanon/catalog/families.json').find((r) => r.view === 'language-agnostic');
  const view = renderView(row, [{ catalog: agnostic }]).text.split('\n');
  const own = view.findIndex((l) => l.startsWith(`- \`${viewed.id}\``));
  assert.ok(own >= 0);
  assert.equal(view[view.findIndex((l, i) => i > own && /^\s+- Duplicate of: /.test(l))], '  - Duplicate of: `PHP-001`');
});

test('check rejects a duplicate_of whose target has a duplicate_of of its own, a chain or a cycle', (t) => {
  const root = makeRoot(t);
  const cat = readJson(root, ORCH_JSON);
  const { s, e, entry } = find(cat, 'ORCH-005');
  entry.duplicate_of = 'ORCH-006';
  writeJson(root, ORCH_JSON, cat);
  run(root, 'generate');
  const r = run(root, 'check');
  assert.equal(r.status, 1, r.out);
  assert.ok(r.lines.some((l) => l.startsWith(`${ORCH_JSON}: sections[${s}].entries[${e}] (ORCH-005)`) && l.includes('ORCH-006') && l.includes('MD-030')), r.out);
});
