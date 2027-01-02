import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex, checkSkill } from './skills.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const script = path.join(here, 'skills.mjs');
const NOT_COPIED = new Set(['.git', 'node_modules', 'vendor', '.claude']);

const scratch = mkdtempSync(path.join(tmpdir(), 'kanon-skills-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

// One copy for the whole file: every test puts back what it changed.
const root = path.join(scratch, 'repo');
cpSync(repoRoot, root, { recursive: true, filter: (from) => from === repoRoot || !NOT_COPIED.has(path.basename(from)) });

const SYMFONY = 'kanon/symfony-kanon/SKILL.md';
const NESTJS = 'kanon/nestjs-kanon/SKILL.md';
const COMPILE = 'kanon/kanon-compile/SKILL.md';

const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

function run(...args) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  const out = r.stdout + r.stderr;
  return { status: r.status, out, lines: out.split('\n').filter(Boolean) };
}
const check = (...args) => run('check', '--root', root, ...args);

function withText(t, rel, text) {
  const before = read(rel);
  t.after(() => writeFileSync(path.join(root, rel), before));
  writeFileSync(path.join(root, rel), text);
}

function withMove(t, from, to) {
  renameSync(path.join(root, from), to);
  t.after(() => renameSync(to, path.join(root, from)));
}

const lineOf = (text, needle) => {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => line.includes(needle));
  assert.notEqual(at, -1, `"${needle}" is in the file`);
  return at + 1;
};

// Exactly one problem, at that line, and it names the token.
function assertOneProblem({ status, out, lines }, rel, line, token) {
  assert.equal(status, 1, out);
  assert.equal(lines.length, 1, out);
  assert.ok(lines[0].startsWith(`${rel}:${line}: `), `expected ${rel}:${line}, got ${lines[0]}`);
  assert.ok(lines[0].includes(token), `expected ${token} in ${lines[0]}`);
}

function countSkillFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !NOT_COPIED.has(entry.name))
    .map((entry) => (entry.isDirectory() ? countSkillFiles(path.join(dir, entry.name)) : Number(entry.name === 'SKILL.md')))
    .reduce((sum, count) => sum + count, 0);
}

// ---- the repo ----------------------------------------------------------------------------

test('the repo passes and every SKILL.md is counted', () => {
  const { status, out, lines } = run('check');
  assert.equal(status, 0, out);
  assert.equal(lines.length, 1, out);
  const [, skills, paths] = out.match(/(\d+) skills?, (\d+) paths? checked/);
  assert.equal(Number(skills), countSkillFiles(repoRoot));
  assert.ok(Number(paths) > 0);
});

test('--list shows every token with its target or the reason it was skipped', () => {
  const { status, out } = check('--list');
  assert.equal(status, 0, out);
  const line = lineOf(read(SYMFONY), 'references/departures.md');
  assert.ok(out.includes(`${SYMFONY}:${line}: resolved references/departures.md -> kanon/symfony-kanon/references/departures.md\n`), out);
  assert.match(out, /kanon\/symfony-kanon\/SKILL\.md:\d+: skipped composer\.json: \S+/);
});

test('a root without a skill is a problem, not a pass', (t) => {
  const empty = path.join(scratch, 'empty');
  mkdirSync(empty);
  t.after(() => rmSync(empty, { recursive: true }));
  const { status, out, lines } = run('check', '--root', empty);
  assert.equal(status, 1, out);
  assert.equal(lines.length, 1, out);
  assert.match(out, /no SKILL\.md/);
});

test('a root that cannot be read does not pass', () => {
  const { status, out } = run('check', '--root', path.join(scratch, 'nowhere'));
  assert.equal(status, 1, out);
  assert.match(out, /nowhere/);
});

for (const args of [[], ['list'], ['check', '--nope'], ['check', '--root']]) {
  test(`bad usage exits 2: ${JSON.stringify(args)}`, () => {
    const { status, out } = run(...args);
    assert.equal(status, 2, out);
    assert.match(out, /usage/);
  });
}

// ---- one wrong path per form --------------------------------------------------------------

// Each `text` is added to the end of symfony-kanon's SKILL.md, all in one run. `token` is the path the problem must
// name, and `at` is how many lines below the first line of its text it starts.
const wrongPaths = [
  { form: 'table cell', at: 2, token: 'references/missing.md', text: '| Writing | Read |\n|---|---|\n| Tests | `references/missing.md` |' },
  { form: 'table cell without outer pipes', at: 3, token: 'references/php-core.md', text: 'Writing | Read\n---|---\nTests | the `php-kanon` skill\nCode | `references/php-core.md`' },
  { form: 'prose', at: 1, token: 'references/missing.md', text: 'Some words first,\nthen read references/missing.md.' },
  { form: 'bold prose', at: 0, token: 'references/missing.md', text: 'Read **references/missing.md** first.' },
  { form: 'emphasis', at: 0, token: 'references/missing.md', text: 'Read _references/missing.md_ first.' },
  { form: 'list item', at: 1, token: 'references/missing.md', text: '- one\n- `references/missing.md`' },
  { form: 'code span', at: 0, token: 'references/missing.md', text: 'Read `references/missing.md`.' },
  { form: 'code span wrapped over a line break', at: 1, token: 'references/missing.md', text: 'Run `cat\nreferences/missing.md` first.' },
  { form: 'placeholder wrapped over a line break', at: 0, token: '<skill dir>/scripts/missing.py', text: 'Run `python3 <skill\ndir>/scripts/missing.py`.' },
  { form: 'fenced block', at: 1, token: 'scripts/missing.mjs', text: '```bash\nnode scripts/missing.mjs\n```' },
  { form: '--opt=path', at: 0, token: 'kanon/missing', text: 'Pass `--working-dir=kanon/missing`.' },
  { form: 'path with a line number', at: 0, token: 'references/missing.md', text: 'See references/missing.md:12.' },
  { form: 'path with an anchor', at: 0, token: 'references/missing.md', text: 'See references/missing.md#writes.' },
  { form: 'relative link', at: 0, token: 'references/missing.md', text: 'Read [the rules](references/missing.md#writes).' },
  { form: 'relative link with ./', at: 0, token: 'references/missing.md', text: 'Read [the rules](./references/missing.md "Rules").' },
  { form: 'reference definition', at: 2, token: 'references/missing.md', text: 'Read [the rules][r].\n\n[r]: references/missing.md' },
  { form: 'HTML attribute', at: 0, token: 'references/missing.md', text: '<a href="references/missing.md">the rules</a>' },
  { form: '../sibling/', at: 0, token: '../php-kanon/references/missing.md', text: 'Read `../php-kanon/references/missing.md`.' },
  { form: '../ out of the repo', at: 0, token: '../../../php-core.md', text: 'Read `../../../php-core.md`.' },
  { form: 'folder', at: 0, token: 'references/missing/', text: 'Read every file in `references/missing/`.' },
  { form: 'folder of a sibling', at: 0, token: '../missing-kanon/references/', text: 'Read `../missing-kanon/references/`.' },
  { form: 'file named as a folder', at: 0, token: 'references/symfony-di.md/', text: 'Read `references/symfony-di.md/`.' },
  { form: 'bare name', at: 0, token: 'missing.md', text: 'Read `missing.md`.' },
  { form: 'bare name one letter off', at: 0, token: 'departurs.md', text: 'Read `departurs.md`.' },
  { form: '<skill>/', at: 0, token: '<skill>/scripts/missing.json', text: 'Read `<skill>/scripts/missing.json`.' },
  { form: '<skills>/', at: 0, token: '<skills>/php-kanon/missing', text: 'Read `<skills>/php-kanon/missing`.' },
  { form: '<skills>/ with an unknown skill', at: 0, token: '<skills>/missing-kanon/references', text: 'Read `<skills>/missing-kanon/references`.' },
  { form: '<skill dir>/', at: 0, token: '<skill dir>/references/missing.json', text: 'Read `<skill dir>/references/missing.json`.' },
  { form: '<pr-skill>/', at: 0, token: '<pr-skill>/scripts/missing.json', text: 'Read `<pr-skill>/scripts/missing.json`.' },
  { form: 'misspelt placeholder', at: 0, token: '<skils>/php-kanon/references', text: 'Read `<skils>/php-kanon/references`.' },
  { form: '.claude/skills/', at: 0, token: '.claude/skills/php-kanon/missing/', text: 'Read `.claude/skills/php-kanon/missing/`.' },
  { form: '~/.claude/skills/', at: 0, token: '~/.claude/skills/missing-kanon/references/', text: 'Read `~/.claude/skills/missing-kanon/references/`.' },
  { form: '~/.agents/playbooks/', at: 0, token: '~/.agents/playbooks/scripts/missing.json', text: 'Read `~/.agents/playbooks/scripts/missing.json`.' },
  { form: '~/.claude/scheduled-tasks/', at: 0, token: '~/.claude/scheduled-tasks/missing/', text: 'Read `~/.claude/scheduled-tasks/missing/`.' },
  { form: 'kanon/', at: 0, token: 'kanon/catalog/missing.json', text: 'Read `kanon/catalog/missing.json`.' },
  { form: 'cross-skill without ../', at: 0, token: 'php-kanon/references/missing.json', text: 'Read `php-kanon/references/missing.json`.' },
  { form: 'a Kanon folder the install does not copy', at: 0, token: 'standards-discovery/kanon/scripts/catalog.mjs', text: 'Run `standards-discovery/kanon/scripts/catalog.mjs`.' },
  { form: 'template with no match', at: 0, token: 'references/<family>.json', text: 'Read `references/<family>.json`.' },
  { form: 'glob with no match', at: 0, token: 'references/*.yml', text: 'Read `references/*.yml`.' },
  { form: 'braces, which are not expanded', at: 0, token: 'references/{symfony,departures}.md', text: 'Read `references/{symfony,departures}.md`.' },
  { form: 'wrong case in the file', at: 0, token: 'references/Symfony.md', text: 'Read `references/Symfony.md`.' },
  { form: 'wrong case in the folder', at: 0, token: 'References/symfony.md', text: 'Read `References/symfony.md`.' },
  { form: 'typo in the first segment', at: 0, token: 'refrences/symfony.md', text: 'Read `refrences/symfony.md`.' },
  { form: 'typo in a folder', at: 0, token: 'refrences/', text: 'Read `refrences/`.' },
  { form: 'leading slash', at: 0, token: '/references/symfony-di.md', text: 'Read `/references/symfony-di.md`.' },
  { form: 'file only in a sibling nobody names', at: 0, token: 'references/php-core.md', text: 'Read `references/php-core.md`.' },
  { form: 'sibling named in the next list item only', at: 0, token: 'php-core.md', text: '- `php-core.md`\n- the `php-kanon` skill' },
  { form: 'sibling whose name is only part of a longer name', at: 0, token: 'references/php-core.md', text: 'The php-kanon-audit skill: `references/php-core.md`.' },
];

test('a wrong path is reported in every form', async (t) => {
  let text = read(SYMFONY);
  const expected = wrongPaths.map(({ form, text: added, token, at }) => {
    text += '\n';
    const line = text.split('\n').length + at;
    text += `${added}\n`;
    return { form, start: `${SYMFONY}:${line}: \`${token}\` ` };
  });
  withText(t, SYMFONY, text);
  const { status, out, lines } = check();
  assert.equal(status, 1, out);
  for (const { form, start } of expected) {
    await t.test(form, () => assert.equal(lines.filter((line) => line.startsWith(start)).length, 1, `${start}\n${out}`));
  }
  assert.equal(lines.length, expected.length, out);
});

test('a wrong path in the front matter is reported', (t) => {
  const before = read(SYMFONY);
  withText(t, SYMFONY, before.replace('`php-core.md`', '`php-cores.md`'));
  const result = check();
  assertOneProblem(result, SYMFONY, lineOf(before, '`php-core.md`'), '`php-cores.md`');
  assert.match(result.out, /fix the path.*name the skill.*KNOWN_TOKENS in kanon\/scripts\/skills\.mjs/i, 'it says what the author can do');
});

test('right paths in the same forms pass', (t) => {
  const text = [
    'Read [the rules](./references/symfony-di.md#writes), **references/departures.md**<br>and _references/symfony-di.md_.',
    '',
    '- The `php-kanon` skill: `php-core.md`, `references/reliability.md:12`, and `<skills>/php-kanon/references/<family>.md`.',
    '- `kanon/catalog/*.json`, `standards-discovery/kanon/catalog/families.json`, `../php-kanon/`, `<skill\ndir>/references/`.',
    '- `<scratch>/report.md`, `~/notes/x.md`, `.ai/rules/x.md`, `<base>:.ai/kanon.yml`, `@nestjs/core`, https://example.com/x.md',
  ].join('\n');
  withText(t, SYMFONY, `${read(SYMFONY)}\n${text}\n`);
  const { status, out } = check();
  assert.equal(status, 0, out);
});

test('a file deleted from references/ is reported at the row that points to it', (t) => {
  withMove(t, 'kanon/symfony-kanon/references/departures.md', path.join(scratch, 'departures.md'));
  assertOneProblem(check(), SYMFONY, lineOf(read(SYMFONY), 'references/departures.md'), '`references/departures.md`');
});

const linesWith = (rel, text) => read(rel).split('\n').flatMap((line, i) => (line.includes(text) ? [`${rel}:${i + 1}`] : []));
const placesIn = (lines) => [...new Set(lines.map((line) => line.split(': ')[0]))];

test('a path to a sibling in the same row does not stand in for the skill\'s own file', (t) => {
  const moved = 'kanon/nestjs-kanon/references/guard-rows.md';
  withMove(t, moved, path.join(scratch, 'guard-rows.md'));
  const { status, out, lines } = check();
  const own = `${NESTJS}:${lineOf(read(NESTJS), '../node-kanon/references/guard-rows.md')}`;
  const elsewhere = buildIndex(root).skills.flatMap(({ file }) => linesWith(file, moved));
  assert.equal(status, 1, out);
  assert.deepEqual(placesIn(lines).sort(), [...elsewhere, own].sort(), out);
  const reports = lines.filter((line) => line.startsWith(`${own}: `));
  assert.equal(reports.length, 1, out);
  assert.ok(reports[0].includes('`references/guard-rows.md`'), out);
});

for (const [renamed, to, text] of [
  ['kanon/kanon-compile/phpstan.json', 'kanon/kanon-compile/static-analysis.json', '`phpstan.json`'],
  ['kanon/kanon-compile/stubs', 'kanon/kanon-compile/declarations', '`stubs/'],
]) {
  test(`renaming ${renamed} is reported at every line that names it`, (t) => {
    withMove(t, renamed, path.join(root, to));
    const { status, out, lines } = check();
    const expected = linesWith(COMPILE, text);
    assert.ok(expected.length > 0);
    assert.equal(status, 1, out);
    assert.deepEqual(placesIn(lines), expected);
  });
}

test('renaming a skill folder is reported at every line that has a path into it', (t) => {
  withMove(t, 'kanon/php-kanon', path.join(root, 'kanon/plain-php-rules'));
  const { status, out, lines } = check();
  assert.equal(status, 1, out);
  const found = placesIn(lines);
  const expected = readdirSync(path.join(root, 'kanon'))
    .map((name) => `kanon/${name}/SKILL.md`)
    .filter((rel) => existsSync(path.join(root, rel)))
    .flatMap((rel) => linesWith(rel, 'php-kanon/references'));
  assert.ok(expected.some((place) => place.startsWith('kanon/standards-discovery/')));
  assert.deepEqual(expected.filter((place) => !found.includes(place)), []);
});

test('a wrong path in a folder only this skill has is reported', (t) => {
  const before = read(COMPILE);
  withText(t, COMPILE, `${before}\nRead \`stubs/missing/\`.\n`);
  assertOneProblem(check(), COMPILE, before.split('\n').length + 1, '`stubs/missing/`');
});

test('a file of another project or of the run is not reported', (t) => {
  const text = [
    'Keep the PRs whose name matches `^factory/(<issue>(-a[0-9]+|-archive)?|precondition-<issue>(-[0-9]+)?)$`.',
    'Read `git show <head-sha>:bootstrap/app.php` and `git show <head-sha>:scripts/build.mjs`.',
    'Write `<scratch>/coverage.md` and `<work>/notes.md`, then present `coverage.md` and `notes.md`.',
    'Laravel: `bootstrap/app.php`, `bootstrap/cache/`. Any project: `CONTRIBUTING.md`, `CHANGELOG.md`, `postcss.config.mjs`.',
  ].join('\n\n');
  withText(t, SYMFONY, `${read(SYMFONY)}\n${text}\n`);
  const { status, out } = check();
  assert.equal(status, 0, out);
});

test('`scripts/` alone is the project\'s folder when the skill has none, and a file in it is still checked', (t) => {
  const before = read(SYMFONY);
  withText(t, SYMFONY, `${before}\nThe rule covers the files under \`scripts/\`.\n\nRun \`scripts/missing.mjs\`.\n`);
  assertOneProblem(check(), SYMFONY, before.split('\n').length + 3, '`scripts/missing.mjs`');
});

test('a bare name that only another run folder has is still reported', (t) => {
  const before = read(SYMFONY);
  withText(t, SYMFONY, `${before}\nRun \`<checkout>/tools/build.mjs\`, then \`build.mjs\`.\n`);
  assertOneProblem(check(), SYMFONY, before.split('\n').length + 1, '`build.mjs`');
});

test('a new skill for another framework passes without an exception', (t) => {
  const dir = path.join(root, 'kanon', 'example-ui-kanon');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'references', 'add-ons'), { recursive: true });
  for (const name of ['components.md', 'state.md', 'tooling.md', 'add-ons/pinia.md']) writeFileSync(path.join(dir, 'references', name), '# Rules\n');
  writeFileSync(
    path.join(dir, 'SKILL.md'),
    `---
name: example-ui-kanon
description: >-
  The Kanon for Vue 3: components, composables and state. Load this BEFORE writing a
  Vue app when the user invokes /example-ui-kanon.
license: MIT
---

# Vue rules

Do not read the project's README.md, CLAUDE.md or \`eslint.config.mjs\` as a rule source.
Read the language-agnostic rules in \`../core-kanon/references/core.md\` first.

| You are writing | Read |
|---|---|
| A component in \`src/components/\` | \`references/components.md\` |
| A composable, \`src/composables/useX.ts\` | \`references/state.md\` |
| Routes, \`src/router/index.ts\` | \`references/components.md\`, section Routing |
| \`vite.config.ts\`, \`package.json\`, \`tsconfig.app.json\` | \`references/tooling.md\` |
| A store | \`references/add-ons/pinia.md\`, when \`pinia\` is a dependency |

- **Stack**: \`vue\` 3, \`vue-router\`, \`@vue/test-utils\`, \`@vitejs/plugin-vue\`, \`unplugin-vue-router/vite\`.
- The files in \`add-ons/\` apply only when their package is installed.

\`\`\`bash
pnpm add -D vitest @vue/test-utils
pnpm exec eslint --config eslint.config.mjs src/
\`\`\`
`
  );
  const { status, out } = check();
  assert.equal(status, 0, out);
});

test('an exception that matches no token any more is reported', (t) => {
  withText(t, NESTJS, read(NESTJS).replaceAll('`structure.md`', 'the structure file'));
  const { status, out, lines } = check();
  assert.equal(status, 1, out);
  assert.equal(lines.length, 1, out);
  assert.match(out, /^kanon\/nestjs-kanon\/SKILL\.md:1: .*`structure\.md`.*KNOWN_TOKENS/);
});

// ---- the sweep ----------------------------------------------------------------------------

// One character added, dropped or in the wrong case. The dot stays: without it a bare name is no path any more.
function typos(part) {
  const middle = Math.floor(part.length / 2);
  const at = part[middle] === '.' ? middle - 1 : middle;
  return [
    `${part.slice(0, at)}q${part.slice(at)}`,
    part.slice(0, at) + part.slice(at + 1),
    part.replace(/[a-z]/i, (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())),
  ].filter((typo) => typo !== part && /[^.]/.test(typo));
}

// Every misspelling of a path: one typo in one part of it.
function misspellings(source) {
  return [...source.matchAll(/<[^<>]+>|[^/<>*]+/g)].flatMap(({ 0: part, index }) => {
    const placeholder = part.startsWith('<');
    // A template segment such as `<family>` stands for any name, so only a leading placeholder can be misspelt.
    if (placeholder && index > 0) return [];
    const wrong = placeholder ? typos(part.slice(1, -1)).map((typo) => `<${typo}>`) : typos(part);
    return wrong.map((typo) => source.slice(0, index) + typo + source.slice(index + part.length));
  });
}

test('a typo in any part of any resolved path is reported at that path', () => {
  const index = buildIndex(root);
  const missed = [];
  let swept = 0;
  for (const skill of index.skills) {
    const text = read(skill.file);
    const paths = checkSkill(text, skill, index)
      .tokens.filter((token) => token.state === 'resolved')
      .map((token) => ({ ...token, wrong: misspellings(text.slice(token.start, token.end)) }));
    // One round misspells every path of the skill once, each in its next way. Paths do not affect each other.
    for (let round = 0; paths.some(({ wrong }) => round < wrong.length); round++) {
      let changed = '';
      let at = 0;
      const planted = [];
      for (const { start, end, line, wrong } of paths.filter((x) => round < x.wrong.length)) {
        changed += text.slice(at, start);
        planted.push({ start: changed.length, line, wrong: wrong[round] });
        changed += wrong[round];
        at = end;
      }
      changed += text.slice(at);
      const found = new Set(
        checkSkill(changed, skill, index)
          .tokens.filter((token) => token.state === 'problem')
          .map((token) => `${token.start}:${token.line}`)
      );
      swept += planted.length;
      missed.push(...planted.filter((x) => !found.has(`${x.start}:${x.line}`)).map((x) => `${skill.file}:${x.line}: ${x.wrong}`));
    }
  }
  assert.ok(swept > 1000, `only ${swept} misspellings were tried`);
  assert.deepEqual(missed, []);
});

// ---- front matter ---------------------------------------------------------------------------

const NAME = 'name: NAME';
// Each case is a skill of its own in the copy, all in one run. NAME stands for the name of its folder.
const DESCRIPTION = 'description: Rules.';

const wrongFrontMatter = [
  { fault: 'nothing before the text', line: 1, says: /---/, lines: ['# Title'] },
  { fault: 'a blank line before it', line: 1, says: /---/, lines: ['', '---', NAME, DESCRIPTION, '---'] },
  { fault: 'never closed', line: 1, says: /not closed/, lines: ['---', NAME, DESCRIPTION] },
  { fault: 'no name', line: 1, says: /`name` is missing/, lines: ['---', DESCRIPTION, '---'] },
  { fault: 'no description', line: 1, says: /`description` is missing/, lines: ['---', NAME, '---'] },
  { fault: 'a name that is not the folder', line: 2, says: /folder/, lines: ['---', 'name: another', DESCRIPTION, '---'] },
  { fault: 'an upper-case name', line: 2, says: /lowercase/, lines: ['---', 'name: Front-Matter', DESCRIPTION, '---'] },
  { fault: 'a double hyphen in the name', line: 2, says: /hyphen/, lines: ['---', 'name: front--matter', DESCRIPTION, '---'] },
  { fault: 'a hyphen at the end of the name', line: 2, says: /hyphen/, lines: ['---', 'name: front-matter-', DESCRIPTION, '---'] },
  { fault: 'a number for a name', line: 2, says: /not as text/, lines: ['---', 'name: 123', DESCRIPTION, '---'] },
  { fault: 'an empty value', line: 3, says: /no value/, lines: ['---', NAME, 'description:', '---'] },
  { fault: 'an empty quoted description', line: 3, says: /empty/, lines: ['---', NAME, 'description: ""', '---'] },
  { fault: 'an empty block', line: 3, says: /empty/, lines: ['---', NAME, 'description: >-', '---'] },
  { fault: 'a colon and a space in a plain value', line: 3, says: /": "/, lines: ['---', NAME, 'description: Rules: all of them.', '---'] },
  { fault: 'a space and a hash in a plain value', line: 3, says: /" #"/, lines: ['---', NAME, 'description: Rules #1.', '---'] },
  { fault: 'a plain value that starts with an indicator', line: 3, says: /starts with/, lines: ['---', NAME, 'description: `php-core.md` rules', '---'] },
  { fault: 'a number with a comma for a description', line: 3, says: /not as text/, lines: ['---', NAME, 'description: 1,000', '---'] },
  { fault: 'a date for a description', line: 3, says: /not as text/, lines: ['---', NAME, 'description: 2026-12-26', '---'] },
  { fault: 'a tab in the indentation', line: 4, says: /tab/, lines: ['---', NAME, 'description: >-', '\tRules.', '---'] },
  { fault: 'a key twice', line: 4, says: /twice/, lines: ['---', NAME, DESCRIPTION, 'description: More.', '---'] },
  { fault: 'no space after the colon', line: 3, says: /space after the colon/, lines: ['---', NAME, 'description:Rules.', '---'] },
  { fault: 'an unclosed double quote', line: 3, says: /quote/, lines: ['---', NAME, 'description: "Rules.', '---'] },
  { fault: 'an unclosed single quote', line: 3, says: /quote/, lines: ['---', NAME, "description: 'It''s", '---'] },
  { fault: 'text after a closing quote', line: 3, says: /quote/, lines: ['---', NAME, 'description: "Rules" more', '---'] },
  { fault: 'an escape JSON does not have', line: 3, says: /escape/, lines: ['---', NAME, 'description: "Rules\\e"', '---'] },
  { fault: 'a plain value on two lines', line: 4, says: /indented/, lines: ['---', NAME, DESCRIPTION, '  More.', '---'] },
  { fault: 'a block header with a number', line: 3, says: /block/, lines: ['---', NAME, 'description: >2', '  Rules.', '---'] },
  { fault: 'a folded line indented more than the first', line: 5, says: /indented/, lines: ['---', NAME, 'description: >-', '  Rules.', '    More.', '---'] },
  { fault: 'a block line indented less than the first', line: 5, says: /indented/, lines: ['---', NAME, 'description: |', '    Rules.', '  More.', '---'] },
  { fault: 'a list', line: 3, says: /cannot read/, lines: ['---', NAME, '- one', DESCRIPTION, '---'] },
  { fault: 'a boolean for a description', line: 3, says: /not as text/, lines: ['---', NAME, 'description: true', '---'] },
  { fault: 'a list for a description', line: 3, says: /starts with/, lines: ['---', NAME, 'description: [Rules]', '---'] },
  { fault: 'lines nested under a description', line: 3, says: /no value/, lines: ['---', NAME, 'description:', '  text: Rules.', '---'] },
  { fault: 'a plain value of another key that YAML rejects', line: 4, says: /": "/, lines: ['---', NAME, DESCRIPTION, 'license: MIT: all of it', '---'] },
  { fault: 'another key twice', line: 5, says: /twice/, lines: ['---', NAME, DESCRIPTION, 'version: 1.0', 'version: 1.1', '---'] },
  { fault: 'an indented line under a key that has a value', line: 5, says: /indented/, lines: ['---', NAME, DESCRIPTION, 'license: MIT', '  text: more', '---'] },
  { fault: 'a tab under another key', line: 5, says: /tab/, lines: ['---', NAME, DESCRIPTION, 'metadata:', '\tauthor: me', '---'] },
  { fault: 'a colon and a space in a nested value', line: 5, says: /": "/, lines: ['---', NAME, DESCRIPTION, 'metadata:', '  note: Rules: all', '---'] },
  { fault: 'an unclosed quote in a nested value', line: 5, says: /quote/, lines: ['---', NAME, DESCRIPTION, 'metadata:', '  author: "me', '---'] },
  { fault: 'a nested value that starts with an indicator', line: 5, says: /starts with/, lines: ['---', NAME, DESCRIPTION, 'metadata:', '  a: `x`', '---'] },
  { fault: 'a list item that starts with an indicator', line: 6, says: /starts with/, lines: ['---', NAME, DESCRIPTION, 'allowed-tools:', '  - Read', '  - *all', '---'] },
  { fault: 'a nested line indented more than its siblings', line: 6, says: /indented .* fits no/, lines: ['---', NAME, DESCRIPTION, 'metadata:', '  a: x', '    b: x', '---'] },
  { fault: 'a nested line indented less than its siblings', line: 6, says: /indented .* fits no/, lines: ['---', NAME, DESCRIPTION, 'metadata:', '   a: x', '  b: x', '---'] },
  { fault: 'a nested line between two levels', line: 7, says: /indented .* fits no/, lines: ['---', NAME, DESCRIPTION, 'metadata:', '  a:', '    b:', '   c: x', '---'] },
  { fault: 'a list item that falls back to the margin', line: 6, says: /indented .* fits no/, lines: ['---', NAME, DESCRIPTION, 'allowed-tools:', '  - Read', '- Grep', '---'] },
  { fault: 'a key among list items', line: 6, says: /indented .* fits no/, lines: ['---', NAME, DESCRIPTION, 'allowed-tools:', '  - Read', '  a: x', '---'] },
  { fault: 'a key after an empty list item', line: 6, says: /indented .* fits no/, lines: ['---', NAME, DESCRIPTION, 'allowed-tools:', '  -', '  a: x', '---'] },
  { fault: 'a nested key twice', line: 6, says: /twice/, lines: ['---', NAME, DESCRIPTION, 'metadata:', '  a: x', '  a: z', '---'] },
  { fault: 'a tab in a nested block', line: 6, says: /tab/, lines: ['---', NAME, DESCRIPTION, 'metadata:', '  note: >-', '\tRules.', '    More.', '---'] },
  { fault: 'a tab after a list dash', line: 5, says: /only spaces after the dash/, lines: ['---', NAME, DESCRIPTION, 'tools:', '  -\tRead', '---'] },
  { fault: 'a space and a tab after a list dash', line: 5, says: /only spaces after the dash/, lines: ['---', NAME, DESCRIPTION, 'tools:', '- \tRead', '---'] },
  { fault: 'a tab between a list dash and a key', line: 5, says: /only spaces after the dash/, lines: ['---', NAME, DESCRIPTION, 'hooks:', '  - \ttype: command', '---'] },
  { fault: 'a tab after the second dash of a line', line: 5, says: /only spaces after the dash/, lines: ['---', NAME, DESCRIPTION, 'pairs:', '  - -\ta', '---'] },
  { fault: 'a tab after a dash with nothing behind it', line: 5, says: /only spaces after the dash/, lines: ['---', NAME, DESCRIPTION, 'tools:', '  -\t', '---'] },
  { fault: '1,025 characters', line: 3, says: /1,?025/, lines: ['---', NAME, `description: ${'x'.repeat(1025)}`, '---'] },
  { fault: '1,025 characters after folding', line: 3, says: /1,?025/, lines: ['---', NAME, 'description: >-', `  ${'x'.repeat(512)}`, `  ${'y'.repeat(512)}`, '---'] },
  { fault: 'a surrogate escape', line: 3, says: /escape/, lines: ['---', NAME, 'description: "Rules \\ud83d\\ude00"', '---'] },
  { fault: 'Windows line ends', line: 1, says: /line 1 must be exactly "---"/, lines: ['---\r', NAME + '\r', DESCRIPTION + '\r', '---\r'] },
];

// Characters YAML does not read as a space or does not allow. Each case has one problem in all, which names the character.
const strangeCharacters = [
  { fault: 'U+00A0 after a colon', line: 3, lines: ['---', NAME, 'description:\u00A0Rules.', '---'] },
  { fault: 'U+00A0 before the name', line: 2, folder: 'no-break-space', lines: ['---', 'name:\u00A0no-break-space', DESCRIPTION, '---'] },
  { fault: 'U+00A0 before a block header', line: 3, lines: ['---', NAME, 'description:\u00A0>-', '  Rules.', '---'] },
  { fault: 'U+00A0 after a block header', line: 3, lines: ['---', NAME, 'description: >-\u00A0', '  Rules.', '---'] },
  { fault: 'U+00A0 after a key with lines below it', line: 4, lines: ['---', NAME, DESCRIPTION, 'metadata:\u00A0', '  author: me', '---'] },
  { fault: 'U+00A0 after a closing quote', line: 4, lines: ['---', NAME, DESCRIPTION, 'license: "MIT"\u00A0', '---'] },
  { fault: 'U+00A0 alone on a line of a block', line: 5, lines: ['---', NAME, 'description: >-', '  Rules.', '\u00A0', '  More.', '---'] },
  { fault: 'U+00A0 in the indentation', line: 5, lines: ['---', NAME, DESCRIPTION, 'metadata:', '\u00A0\u00A0author: me', '---'] },
  { fault: 'U+00A0 inside a description', line: 3, lines: ['---', NAME, 'description: Rules\u00A0first.', '---'] },
  { fault: 'U+3000 after a colon', line: 3, lines: ['---', NAME, 'description:\u3000Rules.', '---'] },
  { fault: 'U+FEFF before a key', line: 4, lines: ['---', NAME, DESCRIPTION, '\uFEFFlicense: MIT', '---'] },
  { fault: 'U+0007 in a plain value', line: 3, lines: ['---', NAME, 'description: Rules\u0007.', '---'] },
  { fault: 'U+0000 in a comment', line: 3, lines: ['---', NAME, '# note\u0000', DESCRIPTION, '---'] },
  { fault: 'U+000D at the end of one line', line: 3, lines: ['---', NAME, DESCRIPTION + '\r', '---'] },
  { fault: 'U+0085 in a plain value', line: 3, lines: ['---', NAME, 'description: Rules\u0085first.', '---'] },
  { fault: 'U+2028 inside a block', line: 5, lines: ['---', NAME, 'description: >-', '  Rules.', '  One\u2028two.', '---'] },
  { fault: 'U+FFFE in a plain value', line: 3, lines: ['---', NAME, 'description: Rules\uFFFE.', '---'] },
  { fault: 'U+FFFF inside a block', line: 4, lines: ['---', NAME, 'description: |', '  Rules\uFFFF.', '---'] },
].map((x) => ({ ...x, only: true, says: new RegExp(x.fault.slice(0, 6).replace('+', '\\+')) }));

const rightDescriptions = {
  'visible text that is not ASCII': ['description: \u201CCaf\u00E9\u201D \u2013 \u041F\u0440\u0430\u0432\u0438\u043B\u0430 \u2014 \u898F\u5247 \u{1F600} \u{1F469}\u200D\u{1F4BB}'],
  'visible text that is not ASCII in a block and in quotes': ['description: >-', '  Caf\u00E9 \u{1F600}', '  \u2019\u898F\u5247\u2019', 'license: "\u00A9 \u00DCber \u{1F600}"'],
  'an escaped backslash before ud83d': ['description: "Rules \\\\ud83d"'],
  '1,024 characters': [`description: ${'x'.repeat(1024)}`],
  '1,024 characters after folding': ['description: >-', `  ${'x'.repeat(511)}`, `  ${'y'.repeat(512)}`],
  '1,024 characters outside the basic plane': [`description: ${'\u{1F600}'.repeat(1024)}`],
  'single quotes': ["description: 'It''s: one #1'"],
  'double quotes': ['description: "Say \\"kanon\\": one #1"'],
  'a literal block': ['description: |', '  Rules:', '', '    more #1'],
  'a colon without a space': ['description: Run a:b and c#d.'],
  'booleans and numbers for other keys': [DESCRIPTION, 'disable-model-invocation: true', 'user-invocable: false', 'version: 1.0'],
  'a nested map': [DESCRIPTION, 'metadata:', '  author: me', '  version: "1.0"', 'license: MIT'],
  'a list': [DESCRIPTION, 'allowed-tools:', '  - Read', '  - Bash(git status:*)', 'license: MIT'],
  'a tab after a colon': ['description:\t>-', '  Rules.', 'license: \tMIT', 'metadata:\t', '  author:\t"me"\t'],
  'a tab after a dash in a block': ['description: |', '  Rules:', '  -\tone'],
  'a list that is not indented': [DESCRIPTION, 'allowed-tools:', '- Read', '- Grep', 'license: MIT'],
  'a list on one line': [DESCRIPTION, 'allowed-tools: [Read, Grep, Bash(git status)]', 'argument-hint: [issue-number]'],
  'a nested map with a comment and a list': [
    ...[DESCRIPTION, 'metadata:', '  author: me', '  # tools', '  tools:', '    - Read', '    - Bash(git status:*)'],
    ...['  tags:', '  - a', '  - b', '  version: 1.0', 'license: MIT'],
  ],
  'a map of three levels': [
    ...[DESCRIPTION, 'hooks:', '  PreToolUse:', '    - matcher: "Bash"', '      hooks:'],
    ...['        - type: command', '          command: npm test', '    - matcher: Edit'],
  ],
  'list items with a colon and no space': [DESCRIPTION, 'links:', '  - https://example.com', '  - kanon:check'],
  'a list in a list': [DESCRIPTION, 'pairs:', '  - - a', '    - b', '  - - c'],
  'a nested key called name': [DESCRIPTION, 'metadata:', '  name: 1.0', '  description:'],
  'a block in a nested map': [DESCRIPTION, 'metadata:', '  note: >-', '    Rules: all', '    of "them', '  author: me'],
  'an empty value for another key': [DESCRIPTION, 'license:'],
  'comments': ['# About the name', DESCRIPTION, 'metadata:', '  # the owner', '  author: me', '# end'],
};

for (const [where, needle] of [
  ['the front matter', '  The Kanon'],
  ['the body', '# '],
]) {
  test(`a byte that is not UTF-8 in ${where} is reported at its line`, (t) => {
    const before = read(SYMFONY);
    const line = before.split('\n').findIndex((x) => x.startsWith(needle)) + 1;
    assert.ok(line > 1);
    const end = before.split('\n').slice(0, line).join('\n').length;
    withText(t, SYMFONY, Buffer.concat([Buffer.from(before.slice(0, end)), Buffer.from([0xa0]), Buffer.from(before.slice(end))]));
    assertOneProblem(check(), SYMFONY, line, 'not valid UTF-8');
  });
}

test('U+FEFF before the front matter is reported', (t) => {
  withText(t, SYMFONY, `\uFEFF${read(SYMFONY)}`);
  const { status, out } = check();
  assert.equal(status, 1, out);
  assert.ok(out.includes(`${SYMFONY}:1: front matter: line 1 must be exactly "---"`), out);
});

test('front matter', async (t) => {
  const cases = [
    ...wrongFrontMatter,
    ...strangeCharacters,
    ...Object.entries(rightDescriptions).map(([what, lines]) => ({ right: what, lines: ['---', NAME, ...lines, '---'] })),
    { right: 'a name of 64 characters', folder: 'n'.repeat(64), lines: ['---', NAME, DESCRIPTION, '---'] },
    { fault: 'a name of 65 characters', folder: 'n'.repeat(65), line: 2, says: /65/, lines: ['---', NAME, DESCRIPTION, '---'] },
  ].map((x, i) => ({ folder: `front-matter-${i}`, ...x }));
  for (const { folder, lines } of cases) {
    const dir = path.join(root, 'general', folder);
    mkdirSync(dir);
    t.after(() => rmSync(dir, { recursive: true }));
    writeFileSync(path.join(dir, 'SKILL.md'), `${lines.join('\n').replaceAll(NAME, `name: ${folder}`)}\n\n# Title\n`);
  }
  const { status, out, lines: found } = check();
  assert.equal(status, 1, out);
  assert.ok(found.every((x) => x.startsWith('general/')), out);
  for (const { fault, right, folder, line, says, only } of cases) {
    const here = found.filter((x) => x.startsWith(`general/${folder}/SKILL.md:`));
    if (right !== undefined) await t.test(`right: ${right}`, () => assert.deepEqual(here, []));
    else {
      await t.test(`fault: ${fault}`, () => {
        const hits = here.filter((x) => x.startsWith(`general/${folder}/SKILL.md:${line}: front matter: `) && says.test(x));
        assert.equal(hits.length, 1, here.join('\n'));
        if (only) assert.equal(here.length, 1, here.join('\n'));
      });
    }
  }
});
