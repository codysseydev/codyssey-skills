import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appRouterFolder, describeAppRouter, frontmatterPaths, routeGlobs } from './app-router.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, 'app-router.mjs');
const refs = path.join(here, '..', '..', 'nextjs-kanon', 'references');
const rule = (name) => path.join(refs, `${name}.md`);
// No background git maintenance in the test repositories, see tests/gitconfig.
const gitconfig = path.join(here, '..', '..', '..', 'tests', 'gitconfig');

const scratch = mkdtempSync(path.join(tmpdir(), 'app-router-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;

const git = (dir, args) => {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_SYSTEM: '/dev/null' };
  const result = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
};
const write = (dir, files) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
};
const commit = (dir, files, message = 'c') => {
  write(dir, files);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', message]);
};
const repoWith = (files) => {
  const dir = path.join(scratch, `repo-${counter++}`);
  mkdirSync(dir);
  git(dir, ['init', '-q', '-b', 'main']);
  commit(dir, files);
  return dir;
};

const APP = {
  'page.tsx': 'export default function Page() { return null; }\n',
  'layout.tsx': 'export default function Layout() { return null; }\n',
  'api/ping/route.ts': 'export function GET() {}\n',
  'globals.css': 'body {}\n',
};
const under = (folder) => Object.fromEntries(Object.entries(APP).map(([file, text]) => [`${folder}/${file}`, text]));
const OTHER = { 'package.json': '{}\n', 'src/lib/api.ts': 'export const a = 1;\n' };

const run = (args) => spawnSync('node', [script, ...args], { encoding: 'utf8' });
const cli = (repo, extra, files) => {
  const result = run(['--repo', repo, ...extra, ...files.map(rule)]);
  assert.equal(result.status, 0, result.stderr);
  const [header, ...rest] = result.stdout.trimEnd().split('\n');
  return { header, byFile: Object.fromEntries(rest.map((line) => [line.slice(0, line.indexOf(': ')), line.slice(line.indexOf(': ') + 2)])) };
};
// Runs the printed pathspecs through a shell, as the orchestrator pastes them.
const shellList = (repo, args, specs) => {
  const result = spawnSync('sh', ['-c', `cd "$1" && shift && git ${args} -- ${specs}`, 'sh', repo], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split('\n').filter(Boolean).sort();
};
const appFiles = (repo, files) => files.filter((file) => /(^|\/)app\//.test(file) && existsSync(path.join(repo, file)));

test('appRouterFolder: root app/ wins, src/app/ alone is used, neither is none', () => {
  assert.deepEqual(appRouterFolder(['app/page.tsx', 'src/lib/a.ts']), { folder: 'app', ignored: null });
  assert.deepEqual(appRouterFolder(['src/app/page.tsx']), { folder: 'src/app', ignored: null });
  assert.deepEqual(appRouterFolder(['app/page.tsx', 'src/app/page.tsx']), { folder: 'app', ignored: 'src/app' });
  assert.deepEqual(appRouterFolder(['src/lib/a.ts', 'application/x.ts', 'src/apps/x.ts', 'pages/a.tsx']), { folder: null, ignored: null });
});

test('routeGlobs: only app/ globs gain a src/ form, and only for src/app', () => {
  const globs = ['app/**', 'src/**', 'app/**/route.ts', '**/*.tsx', 'app/layout.tsx', 'next.config.*'];
  assert.deepEqual(routeGlobs(globs, 'src/app'), ['app/**', 'src/app/**', 'src/**', 'app/**/route.ts', 'src/app/**/route.ts', '**/*.tsx', 'app/layout.tsx', 'src/app/layout.tsx', 'next.config.*']);
  assert.equal(routeGlobs(globs, 'app'), globs);
  assert.equal(routeGlobs(globs, null), globs);
  assert.deepEqual(routeGlobs(['app/**', 'app/**'], 'src/app'), ['app/**', 'src/app/**']);
});

test('describeAppRouter: one line for each of the four cases', () => {
  assert.equal(describeAppRouter({ folder: 'app', ignored: null }), 'App Router folder: `app/`');
  assert.equal(describeAppRouter({ folder: 'src/app', ignored: null }), 'App Router folder: `src/app/` (no `app/` at the repo root)');
  assert.equal(describeAppRouter({ folder: 'app', ignored: 'src/app' }), 'App Router folder: `app/` (`src/app/` exists too and Next.js ignores it)');
  assert.equal(describeAppRouter({ folder: null, ignored: null }), 'App Router folder: none (no `app/` or `src/app/`)');
});

test('frontmatterPaths: reads the paths: list of the front matter and nothing after it', () => {
  assert.deepEqual(frontmatterPaths("---\npaths:\n  - 'app/**'\n  - 'src/lib/**'\n---\n\n  - 'not/a/path'\n"), ['app/**', 'src/lib/**']);
  assert.deepEqual(frontmatterPaths('# no front matter\n'), []);
});

test('cli: a root app/ prints the globs of the rule file unchanged', () => {
  const repo = repoWith({ ...OTHER, ...under('app') });
  const { header, byFile } = cli(repo, ['--head', 'HEAD'], ['access-and-security']);
  assert.equal(header, 'App Router folder: `app/`');
  assert.equal(byFile['access-and-security.md'], frontmatterPaths(readFileSync(rule('access-and-security'), 'utf8')).map((g) => `':(top,glob)${g}'`).join(' '));
});

test('cli: with src/app/ only, the printed pathspecs route src/app files like app/ files, in a shell', () => {
  const repo = repoWith({ ...OTHER, ...under('src/app') });
  const { header, byFile } = cli(repo, ['--head', 'HEAD'], ['access-and-security', 'data-and-rendering', 'ui-a11y-seo']);
  assert.equal(header, 'App Router folder: `src/app/` (no `app/` at the repo root)');
  const files = (name) => shellList(repo, 'ls-files', byFile[`${name}.md`]);
  assert.deepEqual(appFiles(repo, files('access-and-security')), ['src/app/api/ping/route.ts', 'src/app/layout.tsx']);
  assert.ok(files('data-and-rendering').includes('src/app/globals.css'));
  assert.ok(files('ui-a11y-seo').includes('src/app/globals.css'));
});

test('cli: the folder comes from the whole tree, so a diff that touches only src/app/x/page.tsx still routes it', () => {
  const repo = repoWith({ ...OTHER, ...under('src/app') });
  commit(repo, { 'src/app/x/page.tsx': 'export default function X() { return null; }\n' });
  const { header, byFile } = cli(repo, ['--head', 'HEAD'], ['data-and-rendering']);
  assert.match(header, /`src\/app\/`/);
  assert.deepEqual(shellList(repo, 'diff --name-only --diff-filter=d HEAD~1...HEAD', byFile['data-and-rendering.md']), ['src/app/x/page.tsx']);
});

test('cli: --head reads that commit, not the working tree', () => {
  const repo = repoWith({ ...OTHER, ...under('app') });
  git(repo, ['mv', 'app', 'src-app-temp']);
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['mv', 'src-app-temp', 'src/app']);
  assert.equal(cli(repo, ['--head', 'HEAD'], ['access-and-security']).header, 'App Router folder: `app/`');
  assert.equal(cli(repo, ['--worktree'], ['access-and-security']).header, 'App Router folder: `src/app/` (no `app/` at the repo root)');
});

test('cli: --worktree sees an unstaged move from app/ to src/app/, and the untracked new files', () => {
  const repo = repoWith({ ...OTHER, ...under('app') });
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  renameSync(path.join(repo, 'app'), path.join(repo, 'src', 'app'));
  assert.equal(git(repo, ['diff', '--cached', '--name-only']), '');
  assert.equal(cli(repo, ['--head', 'HEAD'], ['access-and-security']).header, 'App Router folder: `app/`');
  const { header, byFile } = cli(repo, ['--worktree'], ['access-and-security']);
  assert.equal(header, 'App Router folder: `src/app/` (no `app/` at the repo root)');
  assert.deepEqual(appFiles(repo, shellList(repo, 'ls-files --cached --others --exclude-standard', byFile['access-and-security.md'])), ['src/app/api/ping/route.ts', 'src/app/layout.tsx']);
});

test('cli: with both folders the root wins and the header says src/app/ is ignored', () => {
  const repo = repoWith({ ...OTHER, ...under('app'), ...under('src/app') });
  const { header, byFile } = cli(repo, ['--head', 'HEAD'], ['access-and-security']);
  assert.equal(header, 'App Router folder: `app/` (`src/app/` exists too and Next.js ignores it)');
  assert.deepEqual(appFiles(repo, shellList(repo, 'ls-files', byFile['access-and-security.md'])), ['app/api/ping/route.ts', 'app/layout.tsx']);
});

test('cli: with neither folder the header says none and the globs are unchanged', () => {
  const repo = repoWith(OTHER);
  const { header, byFile } = cli(repo, ['--head', 'HEAD'], ['access-and-security']);
  assert.equal(header, 'App Router folder: none (no `app/` or `src/app/`)');
  assert.ok(!byFile['access-and-security.md'].includes('src/app/'));
});

test('cli: core.md is printed, as the union of the three files that define it, only when all three are given', () => {
  const repo = repoWith({ ...OTHER, ...under('src/app') });
  const three = ['types-and-tests', 'ui-a11y-seo', 'design-principles'];
  const { byFile } = cli(repo, ['--head', 'HEAD'], three);
  const union = new Set(three.flatMap((name) => frontmatterPaths(readFileSync(rule(name), 'utf8'))));
  const printed = byFile['core.md'].split(' ').map((spec) => spec.slice(`':(top,glob)`.length, -1));
  assert.deepEqual(new Set(printed.filter((glob) => !glob.startsWith('src/app/'))), union);
  assert.ok(printed.includes('src/app/**/*.tsx'));
  assert.equal(Object.hasOwn(cli(repo, ['--head', 'HEAD'], three.slice(0, 2)).byFile, 'core.md'), false);
});

test('cli: bad input exits 2 with a message, and nothing is printed', () => {
  const repo = repoWith(OTHER);
  const notRepo = path.join(scratch, 'plain');
  mkdirSync(notRepo);
  const noPaths = path.join(scratch, 'no-paths.md');
  writeFileSync(noPaths, '# Title\n');
  const bad = (args, pattern) => {
    const result = run(args);
    assert.equal(result.status, 2, `${args.join(' ')}: ${result.stderr}`);
    assert.match(result.stderr, pattern);
    assert.equal(result.stdout, '');
  };
  const ok = rule('tooling');
  bad(['--head', 'HEAD', ok], /missing --repo/);
  bad(['--repo', repo, ok], /exactly one of/);
  bad(['--repo', repo, '--head', 'HEAD', '--worktree', ok], /exactly one of/);
  bad(['--repo', repo, '--head', 'HEAD'], /at least one rule file/);
  bad(['--repo', notRepo, '--head', 'HEAD', ok], /not a git repository/);
  bad(['--repo', repo, '--head', 'deadbeef', ok], /not a commit/);
  bad(['--repo', repo, '--head', '--output=/tmp/x', ok], /--head has no value/);
  bad(['--repo', repo, '--head', '-x', ok], /not a commit/);
  bad(['--repo', repo, '--head', 'HEAD', noPaths], /no paths:/);
  bad(['--repo', repo, '--head', 'HEAD', path.join(scratch, 'missing.md')], /cannot read/);
  for (const item of ['  - "app/**"', '  - app/**', "  - 'app/**' # note"]) {
    const odd = path.join(scratch, 'odd-paths.md');
    writeFileSync(odd, `---\npaths:\n  - 'src/**'\n${item}\n---\n`);
    bad(['--repo', repo, '--head', 'HEAD', odd], /odd-paths\.md: line 4 is not a `  - '<glob>'` item of paths:/);
  }
  bad(['--repo', repo, '--head', 'HEAD', '--bogus', ok], /bad argument/);
});

test('both framework-context blocks tell the auditor which folder `app/` means', () => {
  const blocks = ['references/fan-out.md', '../kanon-codebase-audit/references/auditor-contract-codebase.md'].map((file) => {
    const text = readFileSync(path.join(here, '..', file), 'utf8');
    const start = text.indexOf('App Router folder: <');
    assert.ok(start > 0, file);
    return text.slice(start, text.indexOf('Follow every carve-out', start));
  });
  assert.equal(blocks[0], blocks[1]);
  assert.match(blocks[0], /`app\/` in your rule file means this folder/);
  assert.match(blocks[0], /STRUCT-012/);
});
