// The TypeScript counterpart of buildExample: an example written as a project in a folder of its own, and the install
// of the real packages the Node and NestJS proofs run against. The catalog keeps `examples.bad` and `examples.good`
// as text (kanon-explain prints them); `bad_project` and `good_project` say where that text goes in the project and
// which other files the project holds. The Next.js proof writes its own `Example.tsx` and is not built here.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NODE_STACKS, isPlainObject, stacksOf } from './shared.mjs';

// The packages every Node proof needs, at exact versions. Oxlint has its own pin in oxlint.mjs. Vitest and
// `@types/node` are here because an example may import them; an entry names the ones it needs in `needs`.
export const TYPESCRIPT_VERSION = '7.1.2';
export const VITEST_VERSION = '5.1.2';
export const TYPES_NODE_VERSION = '26.6.12';
export const NODE_PINS = { typescript: TYPESCRIPT_VERSION, vitest: VITEST_VERSION, '@types/node': TYPES_NODE_VERSION };

// Where the text of `bad` and `good` goes when an example names no path. Keyed by stack, so another stack can give a
// `.vue` or `.tsx` name.
export const DEFAULT_EXAMPLE_PATH = { nextjs: 'Example.tsx', node: 'src/example.ts', nestjs: 'src/example.ts' };

// The `compilerOptions` of "Config to copy" in node-tooling.md and nestjs-tooling.md (a test keeps them equal), with
// `skipLibCheck` added for the proofs: the errors of a package's own types are not the example's.
const NODE_OPTIONS = {
  strict: true,
  noImplicitOverride: true,
  noFallthroughCasesInSwitch: true,
  noImplicitReturns: true,
  noUncheckedSideEffectImports: true,
  noUnusedParameters: true,
  noUncheckedIndexedAccess: true,
  module: 'nodenext',
  target: 'esnext',
  verbatimModuleSyntax: true,
  erasableSyntaxOnly: true,
  rewriteRelativeImportExtensions: true,
  noEmit: true,
  types: ['node'],
};
export const COMPILER_OPTIONS = {
  node: NODE_OPTIONS,
  nestjs: (({ erasableSyntaxOnly, ...rest }) => ({ ...rest, experimentalDecorators: true, emitDecoratorMetadata: true }))(NODE_OPTIONS),
};
export const INCLUDE = ['src', 'test', 'scripts', 'vitest.config.ts'];

// `nestjs` for an entry that is in the nestjs stack only (its example may use decorators), `node` for any other.
export const projectStackOf = (stacks) => (stacks.includes('node') || !stacks.includes('nestjs') ? 'node' : 'nestjs');

// The stacks of the Node packs an entry is in effect in: the ones that take it, less the ones a spec of it says another
// pack replaces it in. `specs` are the spec files that may carry `superseded_in`.
export function effectiveStacks(id, entry, supersededIn) {
  return stacksOf(entry).filter((stack) => NODE_STACKS.includes(stack) && !supersededIn(id).includes(stack));
}

// One line per example project that names a file twice. The schema already refuses `..`, `.` and empty segments,
// absolute paths and backslashes, so two spellings of one path cannot differ.
export function checkExampleFiles(catalog) {
  const problems = [];
  for (const { id, entry } of catalog.all ?? []) {
    for (const kind of ['bad', 'good']) {
      const project = entry.examples?.[`${kind}_project`];
      if (!project) continue;
      const paths = [...(project.path === undefined ? [] : [project.path]), ...(project.files ?? []).map((f) => f.path)];
      for (const file of new Set(paths.filter((p, i) => paths.indexOf(p) !== i))) {
        problems.push(`${id}: ${kind}_project names ${file} twice`);
      }
    }
  }
  return problems;
}

// The files of one example: the text of `bad` or `good` at its path, and the other files of the project. `stack` gives the
// default path. An example with no text has none.
export function exampleFiles(entry, kind, stack) {
  const code = entry.examples?.[kind];
  if (typeof code !== 'string') return [];
  const project = entry.examples?.[`${kind}_project`] ?? {};
  return [{ path: project.path ?? DEFAULT_EXAMPLE_PATH[stack], code }, ...(project.files ?? [])];
}

export const projectJson = () => `${JSON.stringify({ private: true, type: 'module' }, null, 2)}\n`;

export function tsconfigText(stack, overrides = {}) {
  const compilerOptions = { ...COMPILER_OPTIONS[stack], skipLibCheck: true, ...overrides };
  for (const [name, value] of Object.entries(overrides)) if (value === undefined) delete compilerOptions[name];
  return `${JSON.stringify({ compilerOptions, include: INCLUDE }, null, 2)}\n`;
}

// Writes a project into `dir`: package.json and tsconfig.json first, then the example's files, so an example may bring
// its own. `compilerOptions` overrides the pack's (an `undefined` value removes an option).
export function writeProject(dir, { stack, files, compilerOptions = {} }) {
  writeFileSync(path.join(dir, 'package.json'), projectJson());
  writeFileSync(path.join(dir, 'tsconfig.json'), tsconfigText(stack, compilerOptions));
  for (const file of files) {
    mkdirSync(path.dirname(path.join(dir, file.path)), { recursive: true });
    writeFileSync(path.join(dir, file.path), file.code);
  }
}

// Makes a folder under `base` (the install folder, so `node_modules` resolves), writes the project, runs `work(dir)`, and
// removes the folder.
export function withProject(base, project, work) {
  const dir = mkdtempSync(path.join(base, 'run-'));
  try {
    writeProject(dir, project);
    return work(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- packages --------------------------------------------------------------------------------

// The version each package is pinned at by the spec files (`specsByFile`: file name to spec, each with its `packages`) and the
// constants above. Returns `{ versions, problems }`: a package pinned at two versions is a problem naming both.
export function pinnedVersions(specsByFile, extra = {}) {
  const versions = { ...NODE_PINS, ...extra };
  const where = Object.fromEntries(Object.keys(versions).map((name) => [name, 'example-project.mjs']));
  const problems = [];
  for (const [file, spec] of Object.entries(specsByFile)) {
    for (const [name, version] of Object.entries(isPlainObject(spec?.packages) ? spec.packages : {})) {
      if (typeof version !== 'string') continue;
      if (name in versions && versions[name] !== version) problems.push(`${name} is pinned at ${versions[name]} in ${where[name]} and at ${version} in ${file}`);
      else {
        versions[name] = version;
        where[name] ??= file;
      }
    }
  }
  return { versions, problems };
}

// Installs `packages` (name -> exact version) into a scratch folder with `npm install --prefix`, as the Oxlint proof does,
// with `--save-exact` and `--ignore-scripts`. `dir` is the real path of the folder. `error` is set when it could not install.
export function installNode(packages) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'kanon-compile-node-')));
  const specs = Object.entries(packages).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, version]) => `${name}@${version}`);
  const run = spawnSync('npm', ['install', '--prefix', dir, ...specs, '--save-exact', '--no-audit', '--no-fund', '--ignore-scripts'], { encoding: 'utf8' });
  const dispose = () => rmSync(dir, { recursive: true, force: true });
  if (run.error || run.status !== 0) {
    const why = run.error?.code === 'ENOENT'
      ? 'npm is missing or not on PATH'
      : `${run.stderr}\n${run.stdout}`.split('\n').map((l) => l.trim()).find((l) => /error|ERR/i.test(l)) ?? `npm exited ${run.status}`;
    dispose();
    return { error: `${specs.join(', ')} could not be installed with "npm install --prefix" (prove needs Node, npm and the network): ${why}`, dispose: () => {} };
  }
  return { ...openNode(dir), dispose };
}

// The install that `installNode` made in `dir`, as a worker thread opens it.
export const openNode = (dir) => ({ dir, bin: (name) => path.join(dir, 'node_modules', '.bin', name) });
