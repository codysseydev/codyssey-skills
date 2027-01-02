// The TypeScript counterpart of buildExample: an example written as a project in a folder of its own, and the install
// of the real packages the Node and NestJS proofs run against. The catalog keeps `examples.bad` and `examples.good`
// as text (kanon-explain prints them); `bad_project` and `good_project` say where that text goes in the project and
// which other files the project holds. The Next.js proof writes its own `Example.tsx` and is not built here.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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

// The files that a proof writes into the project folder itself.
export const GUARD_TEST = 'test/architectureRules.test.ts';
export const OXLINT_CONFIG = 'kanon.oxlintrc.json';
export const PROOF_TSCONFIG = 'tsconfig.kanon-proof.json';
const PROOF_FILES = [GUARD_TEST, OXLINT_CONFIG, PROOF_TSCONFIG];

// `nestjs` for an entry that is in the nestjs stack only (its example may use decorators), `node` for any other.
export const projectStackOf = (stacks) => (stacks.includes('node') || !stacks.includes('nestjs') ? 'node' : 'nestjs');

// The stacks of the Node packs an entry is in effect in: the ones that take it, less the ones a spec of it says another
// pack replaces it in. `specs` are the spec files that may carry `superseded_in`.
export function effectiveStacks(id, entry, supersededIn) {
  return stacksOf(entry).filter((stack) => NODE_STACKS.includes(stack) && !supersededIn(id).includes(stack));
}

// The schema's own pattern for a project path, read from the file so the two cannot drift.
const PATH_PATTERN = new RegExp(JSON.parse(readFileSync(new URL('../../catalog/schema.json', import.meta.url), 'utf8')).$defs.project_path.pattern);

// The file systems of macOS and Windows ignore the case of a name. They also take some other letters for an ASCII one (U+017F for
// `s`), which `toLowerCase` does not, so `refusedName` refuses every name that is not ASCII.
const sameCase = (file) => file.toLowerCase();

// Why an example may not hold a file of this name, or undefined. An example is data: no tool of a proof may load a file of it as its
// own config or package. The refusal stands also where a guard row could read the name, as NTOOL-005 could with `vite.config.ts`.
function refusedName(file) {
  if (/[^\x20-\x7e]/.test(file)) return 'has a character that is not printable ASCII, and a file system may take it for another one';
  const name = sameCase(file);
  const segments = name.split('/');
  if (segments.includes('node_modules')) return 'is in node_modules, where it would stand in for an installed package';
  if (segments.some((segment) => segment.startsWith('.'))) return 'has a segment that starts with a dot, and tools read such files as settings';
  if (/^(?:postcss|vite)\.config\.|^vitest\.workspace\./.test(segments.at(-1))) return 'has the name of a config file of the tools that prove it';
  const taken = PROOF_FILES.find((own) => `${own.toLowerCase()}/`.startsWith(`${name}/`) || name.startsWith(`${own.toLowerCase()}/`));
  return taken && `takes the place of ${taken}, which the proof writes`;
}

// One line per example project path that the catalog check must refuse: a path the schema refuses, a name that `refusedName`
// refuses, a trailing slash, a declaration file for the text (`bad` or `good`), a path named twice, a path that is a file and also
// the folder of another, and a file at the default path of the text when the project gives that text no path of its own. The last
// three ignore the case.
export function checkExampleFiles(catalog) {
  const problems = [];
  for (const { id, entry } of catalog.all ?? []) {
    for (const kind of ['bad', 'good']) {
      const project = entry.examples?.[`${kind}_project`];
      const where = `${id}: ${kind}_project`;
      const named = [...(project?.path === undefined ? [] : [project.path]), ...(project?.files ?? []).map((f) => f.path)];
      if (project) {
        for (const file of new Set(named.filter((p) => typeof p === 'string' && !PATH_PATTERN.test(p)))) {
          problems.push(`${where} path ${file} is not a relative path of plain segments (no leading slash, backslash, empty, . or .. segment)`);
        }
        for (const file of new Set(named.filter((p) => typeof p === 'string' && PATH_PATTERN.test(p) && p.endsWith('/')))) {
          problems.push(`${where} path ${file} has a trailing slash, so it names a folder`);
        }
        for (const file of new Set(named.filter((p) => typeof p === 'string' && PATH_PATTERN.test(p)))) {
          const why = refusedName(file);
          if (why) problems.push(`${where} path ${file} ${why}`);
        }
        if (/\.d\.(?:[^/]*\.)?[cm]?ts$/i.test(project.path ?? '')) {
          problems.push(`${where} path ${project.path} is a declaration file, and tsc and Oxlint report nothing in one; give the ${kind} text another name`);
        }
      }
      const defaults = typeof entry.examples?.[kind] === 'string' && project?.path === undefined
        ? stacksOf(entry).filter((stack) => NODE_STACKS.includes(stack)).map((stack) => DEFAULT_EXAMPLE_PATH[stack])
        : [];
      const others = (project?.files ?? []).map((f) => f.path).filter((p) => typeof p === 'string');
      for (const file of new Set(others.filter((p) => defaults.some((d) => sameCase(d) === sameCase(p))))) {
        problems.push(`${where} has a file at ${file}, which is where the ${kind} text goes by default; give the project a "path" for the text`);
      }
      const all = [...new Set([...named, ...defaults])].filter((p) => typeof p === 'string');
      const first = new Map();
      const twice = new Set();
      for (const file of named.filter((p) => typeof p === 'string')) {
        const known = first.get(sameCase(file));
        if (known === undefined) first.set(sameCase(file), file);
        else twice.add(known === file ? `names ${file} twice` : `names ${known} and ${file}, which are one file where the case of a name is ignored`);
      }
      for (const why of twice) problems.push(`${where} ${why}`);
      for (const file of all.filter((p) => all.some((q) => sameCase(q).startsWith(`${sameCase(p)}/`)))) problems.push(`${where} has ${file} as a file and a folder`);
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

// `overrides` changes the options of the pack (an `undefined` value removes an option).
export function tsconfigText(stack, overrides = {}) {
  const compilerOptions = { ...COMPILER_OPTIONS[stack], skipLibCheck: true, ...overrides };
  for (const [name, value] of Object.entries(overrides)) if (value === undefined) delete compilerOptions[name];
  return `${JSON.stringify({ compilerOptions, include: INCLUDE }, null, 2)}\n`;
}

// Writes a project into `dir`: package.json and tsconfig.json first, then the example's files, so an example may bring
// its own.
export function writeProject(dir, { stack, files }) {
  writeFileSync(path.join(dir, 'package.json'), projectJson());
  writeFileSync(path.join(dir, 'tsconfig.json'), tsconfigText(stack));
  for (const file of files) {
    const target = path.resolve(dir, file.path);
    if (!target.startsWith(`${path.resolve(dir)}${path.sep}`)) throw new Error(`${file.path} is outside the project folder`);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.code);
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
