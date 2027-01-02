// node --test kanon/kanon-explain/scripts/explain.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, linkSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validate } from '../../kanon-pr-audit/scripts/findings.mjs';
import { loadCatalog, renderReport } from './explain.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const script = path.join(here, 'explain.mjs');
const FIXTURES = path.join(here, 'fixtures');
const FINDINGS = path.join(FIXTURES, 'findings.json');
const CATALOG = path.join(FIXTURES, 'catalog');
const SCHEMA = JSON.parse(readFileSync(path.join(here, '..', 'references', 'explanations.schema.json'), 'utf8'));
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

const explain = (args) => {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: repoRoot, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
const scratch = (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-explain-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// Runs the fixture and returns the parsed JSON, the markdown and the exit result.
const runFixture = (t, { findings = FINDINGS, catalog = CATALOG } = {}) => {
  const dir = scratch(t);
  const outJson = path.join(dir, 'explanations.json');
  const outReport = path.join(dir, 'explanations.md');
  const r = explain(['--findings', findings, '--catalog', catalog, '--out-json', outJson, '--out-report', outReport]);
  return { ...r, dir, outJson, outReport };
};
const loaded = (t) => {
  const r = runFixture(t);
  assert.equal(r.code, 0, r.stderr);
  return { json: readJson(r.outJson), md: readFileSync(r.outReport, 'utf8') };
};
const catalogEntry = (id) => {
  for (const name of readdirSync(CATALOG)) {
    if (name === 'schema.json' || name === 'families.json') continue;
    for (const section of readJson(path.join(CATALOG, name)).sections) {
      for (const entry of section.entries) if (entry.id === id) return entry;
    }
  }
  throw new Error(`fixture catalog has no ${id}`);
};
const withFindings = (t, mutate) => {
  const dir = scratch(t);
  const value = readJson(FINDINGS);
  mutate(value);
  const file = path.join(dir, 'findings.json');
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  return file;
};

test('one record per distinct rule ID, each listing every file and line of that ID', (t) => {
  const { json } = loaded(t);
  const findings = readJson(FINDINGS).findings;
  const ids = [...new Set(findings.map((f) => f.id))].sort();
  assert.deepEqual(json.rules.map((r) => r.id).sort(), ids);
  for (const record of json.rules) {
    const expected = findings.filter((f) => f.id === record.id).map((f) => `${f.file}:${f.line}`).sort();
    assert.deepEqual(record.findings.map((l) => `${l.file}:${l.line}`).sort(), expected);
  }
  assert.deepEqual(json.run, { framework: 'laravel', base: 'base0', head: 'head0' });
});

test('a rule with why, examples and sources carries the catalog values unchanged', (t) => {
  const { json } = loaded(t);
  const entry = catalogEntry('ARCH-001');
  const record = json.rules.find((r) => r.id === 'ARCH-001');
  assert.equal(record.why, entry.why);
  assert.deepEqual(record.examples, entry.examples);
  assert.deepEqual(record.sources, entry.sources);
  assert.equal(record.keyword, entry.keyword);
  assert.equal(record.rule, entry.rule);
  assert.deepEqual(Object.keys(record), ['id', 'family', 'keyword', 'rule', 'items', 'table', 'why', 'examples', 'sources', 'findings']);
  assert.deepEqual(Object.keys(record.findings[0]), ['file', 'line', 'kind', 'why']);
});

test('explanations.json validates against explanations.schema.json', (t) => {
  const { json } = loaded(t);
  assert.deepEqual(validate(SCHEMA, json), []);
  assert.notDeepEqual(validate(SCHEMA, { ...json, extra: 1 }), []);
  assert.notDeepEqual(validate(SCHEMA, { run: json.run, rules: [{ ...json.rules[0], why: 5 }] }), []);
});

test('a rule missing why, examples and sources gets null, null and [] in the record', (t) => {
  const { json } = loaded(t);
  const record = json.rules.find((r) => r.id === 'ORCH-001');
  assert.equal(record.why, null);
  assert.equal(record.examples, null);
  assert.deepEqual(record.sources, []);
});

test('examples with only one of bad or good stay as the catalog has them', (t) => {
  const { json, md } = loaded(t);
  assert.deepEqual(json.rules.find((r) => r.id === 'TEST-001').examples, catalogEntry('TEST-001').examples);
  const section = md.split('## TEST-001')[1].split('\n## ')[0];
  assert.match(section, /\*\*Good\*\*/);
  assert.doesNotMatch(section, /\*\*Bad\*\*/);
});

test('the family is the finding family, the keyword the catalog keyword, and the catalog is looked up by ID only', (t) => {
  const { json } = loaded(t);
  const core = json.rules.find((r) => r.id === 'CORE-001');
  assert.equal(core.family, 'core');
  assert.equal(core.keyword, 'MUST NOT');
  assert.equal(core.why, catalogEntry('CORE-001').why);
});

test('suggestions are explained and keep their kind; dropped entries are ignored', (t) => {
  const { json, md } = loaded(t);
  assert.equal(json.rules.find((r) => r.id === 'CORE-001').findings[0].kind, 'suggestion');
  assert.match(md, /`app\/Orders\/c\.php:33` \(suggestion\)/);
  assert.equal(json.rules.some((r) => r.id === 'ARCH-999'), false);
  assert.match(md, /5 finding\(s\) and 1 suggestion\(s\)/);
});

test('records sort by highest severity then ID, locations by file then line', (t) => {
  const { json } = loaded(t);
  assert.deepEqual(json.rules.map((r) => r.id), ['ARCH-001', 'CORE-001', 'ORCH-001', 'ORCH-002', 'TEST-001']);
  assert.deepEqual(json.rules.find((r) => r.id === 'ORCH-001').findings.map((l) => l.file), ['app/Orders/a.php', 'app/Orders/b.php']);
});

test('a rule with no catalog why shows each finding own why at its location, labelled as the finding own', (t) => {
  const { md } = loaded(t);
  const section = md.split('## ORCH-001')[1].split('\n## ')[0];
  assert.doesNotMatch(section, /Why the rule exists/);
  assert.match(section, /`app\/Orders\/a\.php:10` \(finding\)\n {2}Finding's own why: a\.php calls a second handler\./);
  assert.match(section, /`app\/Orders\/b\.php:20` \(finding\)\n {2}Finding's own why: b\.php calls two handlers from one controller\./);
  const withWhy = md.split('## ARCH-001')[1].split('\n## ')[0];
  assert.match(withWhy, /\*\*Why the rule exists\*\*\n\nA handler outside its use case folder hides what the feature does\./);
  assert.doesNotMatch(withWhy, /Finding's own why/);
});

test('every catalog source URL of a rule appears as a link; a rule without sources says so', (t) => {
  const { md } = loaded(t);
  for (const id of ['ARCH-001', 'TEST-001']) {
    for (const url of catalogEntry(id).sources) assert.ok(md.includes(`[${url}](${url})`), url);
  }
  const section = md.split('## ORCH-001')[1].split('\n## ')[0];
  assert.match(section, /\*\*Codyssey sources\*\*\n\nNo Codyssey source yet\./);
});

test('examples are fenced with a fence longer than any backtick run inside them', (t) => {
  const { md } = loaded(t);
  assert.match(md, /\*\*Bad\*\*\n\n````\nnamespace App\\Services;[\s\S]*```php\nnested fence\n```\n````\n/);
  assert.match(md, /\*\*Good\*\*\n\n```\nnamespace App\\Subscriptions/);
});

test('the same inputs give identical bytes, and the output holds no absolute path', (t) => {
  const a = runFixture(t);
  const b = runFixture(t);
  assert.equal(a.code, 0, a.stderr);
  assert.equal(b.code, 0, b.stderr);
  assert.equal(readFileSync(a.outJson, 'utf8'), readFileSync(b.outJson, 'utf8'));
  assert.equal(readFileSync(a.outReport, 'utf8'), readFileSync(b.outReport, 'utf8'));
  assert.equal(readFileSync(a.outReport, 'utf8').includes(repoRoot), false);
  assert.equal(readFileSync(a.outJson, 'utf8').includes(repoRoot), false);
});

test('a rule ID missing from the catalog exits 2, names the ID and writes nothing', (t) => {
  const findings = withFindings(t, (v) => {
    v.findings.push({ ...v.findings[0], id: 'ZZZZ-404', file: 'app/z.php' });
  });
  const r = runFixture(t, { findings });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /ZZZZ-404/);
  assert.match(r.stderr, /stale/);
  assert.equal(existsSync(r.outJson), false);
  assert.equal(existsSync(r.outReport), false);
});

test('a rule ID whose catalog file has no row in families.json names that file and the missing row', (t) => {
  const catalog = path.join(scratch(t), 'catalog');
  cpSync(CATALOG, catalog, { recursive: true });
  writeFileSync(path.join(catalog, 'broken.json'), '{');
  writeFileSync(path.join(catalog, 'new-topic.json'), JSON.stringify({ family: 'new-topic', sections: [{ entries: [{ id: 'ZZZZ-404' }] }] }));
  const findings = withFindings(t, (v) => {
    v.findings.push({ ...v.findings[0], id: 'ZZZZ-404', file: 'app/z.php' });
  });
  const r = runFixture(t, { findings, catalog });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /rule ZZZZ-404 is not in the catalog: new-topic\.json holds it, but families\.json has no row for "new-topic"\. Refresh the catalog copy, or add the row where the catalog is edited/);
});

test('a findings file that does not validate exits 2, names the cause and writes nothing', (t) => {
  const findings = withFindings(t, (v) => {
    delete v.findings[0].why;
  });
  const r = runFixture(t, { findings });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /missing required property "why"/);
  assert.equal(existsSync(r.outJson), false);
  assert.equal(existsSync(r.outReport), false);
});

test('a findings file that is not JSON exits 2', (t) => {
  const dir = scratch(t);
  const file = path.join(dir, 'findings.json');
  writeFileSync(file, '{ nope');
  const r = runFixture(t, { findings: file });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /not readable as JSON/);
});

test('an ID in two catalog files exits 2 and names both files', (t) => {
  const dir = scratch(t);
  const catalog = path.join(dir, 'catalog');
  cpSync(CATALOG, catalog, { recursive: true });
  cpSync(path.join(CATALOG, 'architecture.json'), path.join(catalog, 'copy.json'));
  writeFileSync(path.join(catalog, 'families.json'), JSON.stringify([...readJson(path.join(CATALOG, 'families.json')), { family: 'copy' }]));
  const r = runFixture(t, { catalog });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /ARCH-001/);
  assert.match(r.stderr, /architecture\.json/);
  assert.match(r.stderr, /copy\.json/);
  assert.equal(existsSync(r.outJson), false);
});

test('a file without a row in families.json is not read, so a family file left over from an older install is harmless', (t) => {
  const catalog = path.join(scratch(t), 'catalog');
  cpSync(CATALOG, catalog, { recursive: true });
  cpSync(path.join(CATALOG, 'architecture.json'), path.join(catalog, 'symfony.json'));
  writeFileSync(path.join(catalog, 'broken.json'), '{');
  const r = runFixture(t, { catalog });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(readJson(r.outJson), loaded(t).json);
});

test('the real catalog: every rule loads, also with the leftover symfony.json of an older install next to it', (t) => {
  const real = path.join(repoRoot, 'kanon', 'catalog');
  const catalog = path.join(scratch(t), 'catalog');
  cpSync(real, catalog, { recursive: true });
  const all = loadCatalog(real);
  assert.equal(all.get('SYM-001').file, 'symfony-di.json');
  writeFileSync(path.join(catalog, 'symfony.json'), JSON.stringify({ family: 'symfony', sections: [{ entries: [{ id: 'SYM-001', rule: 'old' }] }] }));
  assert.deepEqual(loadCatalog(catalog), all);
});

test('a catalog folder without a readable families.json exits 2 and names it', (t) => {
  for (const text of [null, '{', '{ "family": "architecture" }']) {
    const catalog = path.join(scratch(t), 'catalog');
    cpSync(CATALOG, catalog, { recursive: true });
    if (text === null) rmSync(path.join(catalog, 'families.json'));
    else writeFileSync(path.join(catalog, 'families.json'), text);
    const r = runFixture(t, { catalog });
    assert.equal(r.code, 2, String(text));
    assert.match(r.stderr, /families\.json/);
  }
});

test('a missing catalog folder exits 2', (t) => {
  const r = runFixture(t, { catalog: path.join(scratch(t), 'nope') });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /catalog folder/);
});

test('a failed run removes a stale output; bad arguments exit 2', (t) => {
  const findings = withFindings(t, (v) => {
    v.findings[0].id = 'ZZZZ-404';
  });
  const dir = scratch(t);
  const outJson = path.join(dir, 'e.json');
  const outReport = path.join(dir, 'e.md');
  writeFileSync(outJson, 'old');
  writeFileSync(outReport, 'old');
  assert.equal(explain(['--findings', findings, '--catalog', CATALOG, '--out-json', outJson, '--out-report', outReport]).code, 2);
  assert.equal(existsSync(outJson), false);
  assert.equal(existsSync(outReport), false);
  assert.equal(explain([]).code, 2);
  assert.equal(explain(['--findings', FINDINGS]).code, 2);
  assert.equal(explain(['--bogus', 'x']).code, 2);
});

test('an output equal to an input or to the other output exits 2 and leaves the input as it was', (t) => {
  const dir = scratch(t);
  const copy = path.join(dir, 'findings.json');
  cpSync(FINDINGS, copy);
  const before = readFileSync(copy, 'utf8');
  const other = path.join(dir, 'e.md');
  assert.equal(explain(['--findings', copy, '--catalog', CATALOG, '--out-json', copy, '--out-report', other]).code, 2);
  assert.equal(explain(['--findings', copy, '--catalog', CATALOG, '--out-json', other, '--out-report', other]).code, 2);
  const link = path.join(dir, 'link.md');
  linkSync(copy, link);
  assert.equal(explain(['--findings', copy, '--catalog', CATALOG, '--out-json', path.join(dir, 'e.json'), '--out-report', link]).code, 2);
  assert.equal(readFileSync(copy, 'utf8'), before);
});

test('items and table are copied from the catalog (null when absent) and rendered after the rule text', (t) => {
  const { json, md } = loaded(t);
  const entry = catalogEntry('ORCH-002');
  const record = json.rules.find((r) => r.id === 'ORCH-002');
  assert.deepEqual(record.items, entry.items);
  assert.deepEqual(record.table, entry.table);
  assert.deepEqual(Object.keys(record).slice(0, 6), ['id', 'family', 'keyword', 'rule', 'items', 'table']);
  const plain = json.rules.find((r) => r.id === 'ARCH-001');
  assert.equal(plain.items, null);
  assert.equal(plain.table, null);
  const section = md.split('## ORCH-002')[1].split('\n## ')[0];
  for (const item of entry.items) assert.ok(section.includes(`\n- ${item}\n`), item);
  for (const row of entry.table) assert.ok(section.includes(`\n${row}\n`), row);
  assert.ok(section.indexOf('A controller **MUST NOT**:') < section.indexOf('| Layer | Does |'));
  assert.ok(section.indexOf('| Controller | route |') < section.indexOf('- contain business logic;'));
});

const BIDI = '\u202e';
const lineOf = (md, needle) => md.split('\n').find((l) => l.includes(needle));

test('a file name with a backtick and a bidi character is shown JSON-escaped in one code span and listed once more', (t) => {
  const file = withFindings(t, (v) => {
    v.findings.find((f) => f.id === 'ORCH-001' && f.line === 10).file = `app/Orders/x${BIDI}\`y.php`;
  });
  const r = runFixture(t, { findings: file });
  assert.equal(r.code, 0, r.stderr);
  const md = readFileSync(r.outReport, 'utf8');
  assert.equal(md.includes(BIDI), false);
  assert.ok(md.includes('- `"app/Orders/x\\u202e\\u0060y.php":10` (finding)\n'));
  assert.ok(md.includes('\\u0060'));
  const section = md.split('\n## Unusual file names (1)\n')[1];
  assert.ok(section !== undefined);
  assert.equal(section, '\nThese names hold control characters or a backtick, so they are shown JSON-escaped.\n\n- `"app/Orders/x\\u202e\\u0060y.php"`\n');
  assert.ok(md.endsWith('\n') && !md.endsWith('\n\n'));
});

test('a finding why with block markdown and a bidi character stays on one escaped line', (t) => {
  const file = withFindings(t, (v) => {
    v.findings.find((f) => f.id === 'ORCH-001' && f.line === 10).why = `first\n## Heading\n- item ${BIDI} tail`;
  });
  const r = runFixture(t, { findings: file });
  assert.equal(r.code, 0, r.stderr);
  const md = readFileSync(r.outReport, 'utf8');
  assert.equal(md.includes(BIDI), false);
  for (const line of md.split('\n')) {
    assert.equal(line.startsWith('## Heading'), false);
    assert.equal(line.startsWith('- item'), false);
  }
  assert.ok(md.includes("\n  Finding's own why: first ## Heading - item \\u202e tail\n"));
});

test('a run base or head with a bidi or newline character is escaped in the header line', (t) => {
  const file = withFindings(t, (v) => {
    v.run.base = `base${BIDI}0`;
    v.run.head = 'head\n# Injected';
  });
  const r = runFixture(t, { findings: file });
  assert.equal(r.code, 0, r.stderr);
  const md = readFileSync(r.outReport, 'utf8');
  assert.equal(md.includes(BIDI), false);
  assert.ok(md.includes('Audit of base\\u202e0..head\\u000a# Injected, framework'));
  assert.equal(md.split('\n').some((l) => l.startsWith('# Injected')), false);
});

test('a finding family with a newline is escaped in the rule heading', (t) => {
  const file = withFindings(t, (v) => {
    for (const f of v.findings.filter((x) => x.id === 'ORCH-001')) f.family = 'archi\n## Injected';
  });
  const r = runFixture(t, { findings: file });
  assert.equal(r.code, 0, r.stderr);
  const md = readFileSync(r.outReport, 'utf8');
  assert.ok(lineOf(md, '## ORCH-001 (family archi\\u000a## Injected, '));
  assert.equal(md.split('\n').some((l) => l.startsWith('## Injected')), false);
});

test('a normal run has no Unusual file names section', (t) => {
  const { md } = loaded(t);
  assert.doesNotMatch(md, /Unusual file names/);
});

test('a findings file with framework vue or nuxt is explained, and the framework reaches the output', (t) => {
  for (const framework of ['vue', 'nuxt']) {
    const findings = withFindings(t, (value) => { value.run.framework = framework; });
    const r = runFixture(t, { findings });
    assert.equal(r.code, 0, r.stderr);
    const json = readJson(r.outJson);
    assert.equal(json.run.framework, framework);
    assert.deepEqual(validate(SCHEMA, json), []);
  }
});

test('a nestjs findings file with a core rule is explained, and the framework reaches the output', (t) => {
  const findings = withFindings(t, (value) => {
    value.run.framework = 'nestjs';
    value.findings = [{ ...value.findings[0], id: 'PHP-055', family: 'core' }];
  });
  const r = runFixture(t, { findings, catalog: path.join(repoRoot, 'kanon', 'catalog') });
  assert.equal(r.code, 0, r.stderr);
  const json = readJson(r.outJson);
  assert.equal(json.run.framework, 'nestjs');
  assert.deepEqual(json.rules.map((rule) => rule.id), ['PHP-055']);
  assert.deepEqual(validate(SCHEMA, json), []);
});

test('a nestjs findings file with a NestJS rule says that the rule is not a catalog entry, not that the copy is stale', (t) => {
  const findings = withFindings(t, (value) => {
    value.run.framework = 'nestjs';
    value.findings[0].id = 'NESTMOD-002';
    value.findings[0].family = 'nestjs-modules';
  });
  const r = runFixture(t, { findings });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /rule NESTMOD-002 is not in the catalog: the rules of typescript-kanon, node-kanon and nestjs-kanon are not catalog entries yet, so they cannot be explained/);
});

test('a vue or nuxt findings file with a TypeScript rule says that the rule is not a catalog entry, not that the copy is stale', (t) => {
  for (const framework of ['vue', 'nuxt']) {
    const findings = withFindings(t, (value) => {
      value.run.framework = framework;
      value.findings[0].id = 'TS-005';
      value.findings[0].family = 'ts-types';
    });
    const r = runFixture(t, { findings });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /rule TS-005 is not in the catalog: the rules of typescript-kanon are not catalog entries yet, so they cannot be explained/);
  }
});

// Renders one rule holding exactly these sources and returns the lines of its sources section.
const sourceLines = (sources) => {
  const rule = { id: 'X-001', family: 'x', keyword: 'MUST', rule: 'r', table: null, items: null, why: null, examples: null, sources, findings: [] };
  const md = renderReport({ run: { framework: 'laravel', base: 'b', head: 'h' }, rules: [rule] }, new Map([['X-001', 'high']]));
  return md.split('**Codyssey sources**\n\n')[1].split('\n\n**Where it was found**')[0].split('\n');
};

test('a source prints as a link whose target is its address: a plain address, a title before it, text after it', () => {
  assert.deepEqual(
    sourceLines([
      'https://example.com/a',
      'MySQL 8.4 manual, ALTER TABLE Statement https://dev.mysql.com/doc/refman/8.4/en/alter-table.html',
      'Tailwind CSS, Theme variables https://tailwindcss.com/docs/theme (read 2026-12-27)',
    ]),
    [
      '- [https://example.com/a](https://example.com/a)',
      '- [MySQL 8.4 manual, ALTER TABLE Statement](https://dev.mysql.com/doc/refman/8.4/en/alter-table.html)',
      '- [Tailwind CSS, Theme variables](https://tailwindcss.com/docs/theme) (read 2026-12-27)',
    ],
  );
});

test('brackets and parentheses in a title or an address cannot break the link', () => {
  assert.deepEqual(
    sourceLines([
      'watch (React Hook Form) https://react-hook-form.com/docs/useform/watch',
      'Arrays [and] a \\ slash https://example.com/a',
      'Wiki https://en.wikipedia.org/wiki/Foo_(bar)',
      'Both https://example.com/a[1]',
    ]),
    [
      '- [watch (React Hook Form)](https://react-hook-form.com/docs/useform/watch)',
      '- [Arrays \\[and\\] a \\\\ slash](https://example.com/a)',
      '- [Wiki](<https://en.wikipedia.org/wiki/Foo_(bar)>)',
      '- [Both](<https://example.com/a[1]>)',
    ],
  );
});

test('a source that is only an address prints as it is, also with parentheses, brackets or a comma', () => {
  const addresses = ['https://en.wikipedia.org/wiki/Foo_(bar)', 'https://example.com/a[1]', 'https://example.com/a<b>', 'https://example.com/a,b,'];
  assert.deepEqual(sourceLines(addresses), addresses.map((address) => `- [${address}](${address})`));
});

test('a comma after the address of a titled source is not a part of the address, a comma inside it is', () => {
  assert.deepEqual(
    sourceLines(['Theme variables https://example.com/a, read 2026-12-27', 'Theme variables https://example.com/a,b,', 'https://example.com/a, read 2026-12-27']),
    ['- [Theme variables](https://example.com/a), read 2026-12-27', '- [Theme variables](https://example.com/a,b),', '- [https://example.com/a](https://example.com/a), read 2026-12-27'],
  );
});

test('a source without an address stays plain text when it holds a space and keeps the old link when it does not', () => {
  assert.deepEqual(sourceLines(['no address here', 'bare-token']), ['- no address here', '- [bare-token](bare-token)']);
});

test('the real catalog: every printed link target is the address of its source string', () => {
  const sources = [];
  for (const { entry } of loadCatalog(path.join(repoRoot, 'kanon', 'catalog')).values()) sources.push(...(entry.sources ?? []));
  assert.ok(sources.length > 2000);
  const lines = sourceLines(sources);
  assert.equal(lines.length, sources.length);
  sources.forEach((source, i) => {
    const address = source.match(/https?:\/\/\S+/)[0];
    assert.equal(lines[i].match(/\]\((?:<([^>]*)>|([^)]*))\)/).slice(1).find((x) => x !== undefined), address, source);
  });
});
