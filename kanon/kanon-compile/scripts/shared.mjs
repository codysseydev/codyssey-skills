// Helpers shared by the PHPArkitect, PHPStan and Deptrac targets of kanon-compile.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const COMPILE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const NOT_GENERATED = /pest|arch\(|expect\(/i;

// What each stack takes: the families it reads and the catalog scopes it compiles. An entry counts for a
// stack only if its family is in `families` and its scope is in `scopes`, so a Next.js entry tagged
// language-agnostic is in the nextjs stack and in no PHP stack. php-core and language-agnostic entries of a PHP
// family belong to all three PHP stacks (laravel, symfony, php). The PHP `families` mirror FRAMEWORK_FAMILIES in
// kanon/kanon-pr-audit/scripts/findings.mjs (the php ones minus 'core', a view; a test keeps them equal). The
// nextjs `families` are the ones kanon/catalog/families.json points at a kanon/nextjs-kanon reference (a test
// keeps them equal).
export const STACKS = {
  laravel: {
    families: [
      'architecture', 'authorization', 'filament', 'http-api', 'integrations', 'isolation',
      'models-domain', 'orchestration-di', 'performance', 'persistence', 'php-core', 'reliability', 'testing',
    ],
    scopes: ['laravel', 'filament', 'php-core', 'language-agnostic'],
  },
  symfony: {
    families: [
      'symfony-di', 'symfony-messenger', 'symfony-controllers', 'symfony-http-api', 'symfony-authorization', 'symfony-domain',
      'symfony-persistence', 'symfony-integrations', 'symfony-console', 'symfony-performance', 'symfony-isolation', 'symfony-testing',
      'php-core', 'reliability',
    ],
    scopes: ['symfony', 'php-core', 'language-agnostic'],
  },
  php: {
    families: ['php-core', 'reliability'],
    scopes: ['php-core', 'language-agnostic'],
  },
  nextjs: {
    families: [
      'access-and-security', 'axios', 'cloudflare', 'cmdk', 'data-and-rendering', 'design-principles', 'heroicons',
      'mutation-testing', 'plausible', 'radix', 'sentry', 'structure', 'syntax-highlighting', 'tooling', 'turnstile',
      'types-and-tests', 'ui-a11y-seo', 'untrusted-content',
    ],
    scopes: ['nextjs', 'language-agnostic'],
  },
  // The Node stacks read the reference files of kanon/typescript-kanon and kanon/node-kanon (a family is a file name
  // there), and nestjs adds the six of kanon/nestjs-kanon. A test keeps the lists equal to those folders. Their rules
  // are prose today, so nothing in the real catalog is in them yet.
  node: {
    families: [
      'ts-design', 'ts-tests', 'ts-tooling', 'ts-types',
      'node-architecture', 'node-http', 'node-isolation', 'node-persistence', 'node-reliability', 'node-security', 'node-testing', 'node-tooling',
    ],
    scopes: ['typescript', 'node', 'language-agnostic'],
  },
  nestjs: {
    families: [
      'ts-design', 'ts-tests', 'ts-tooling', 'ts-types',
      'node-architecture', 'node-http', 'node-isolation', 'node-persistence', 'node-reliability', 'node-security', 'node-testing', 'node-tooling',
      'nestjs-handlers', 'nestjs-http', 'nestjs-modules', 'nestjs-persistence', 'nestjs-testing', 'nestjs-tooling',
    ],
    scopes: ['typescript', 'node', 'nestjs', 'language-agnostic'],
  },
};
// The stacks each command takes. One table, read by the argument parser and by the messages that name them.
export const TOOL_STACKS = {
  phparkitect: ['laravel', 'symfony', 'php'],
  phpstan: ['laravel', 'symfony', 'php'],
  deptrac: ['laravel', 'symfony', 'php'],
  oxlint: ['nextjs', 'node', 'nestjs'],
  tsc: ['node', 'nestjs'],
  vitest: ['node', 'nestjs'],
};
export const NODE_STACKS = ['node', 'nestjs'];
export const inStack = (stack, entry) => STACKS[stack].families.includes(entry.family) && STACKS[stack].scopes.includes(entry.scope);
export const stacksOf = (entry) => Object.keys(STACKS).filter((stack) => inStack(stack, entry));
// The stacks of a catalog item (`{ entry, check }`). An item without an entry, as a test helper may pass, shares every stack.
export const stacksOfItem = (item) => (item?.entry ? stacksOf(item.entry) : Object.keys(STACKS));

export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

export const TOKEN = /\{([a-z_]+)\}/g;
export const PER_TOKENS = new Set(['item', 'others']);

export function tokensIn(value) {
  if (typeof value === 'string') return [...value.matchAll(TOKEN)].map((m) => m[1]);
  if (Array.isArray(value)) return value.flatMap(tokensIn);
  if (value && typeof value === 'object') return Object.values(value).flatMap(tokensIn);
  return [];
}

// Tokens written inside a longer string. Only a whole element is substituted, except {item}.
export function embeddedTokens(value) {
  if (typeof value === 'string') {
    return /^\{[a-z_]+\}$/.test(value) ? [] : [...value.matchAll(TOKEN)].map((m) => m[1]).filter((t) => t !== 'item');
  }
  if (Array.isArray(value)) return value.flatMap(embeddedTokens);
  return [];
}

// Replaces {item}, {others} and {param} in an argument list. A list parameter written as a whole
// element of an array is spliced into it.
export function substitute(value, ctx) {
  if (Array.isArray(value)) {
    return value.flatMap((element) => {
      const whole = typeof element === 'string' ? /^\{([a-z_]+)\}$/.exec(element) : null;
      if (whole && whole[1] === 'others') return ctx.others;
      if (whole && whole[1] !== 'item' && ctx.values[whole[1]] !== undefined) return ctx.values[whole[1]];
      return [substitute(element, ctx)];
    });
  }
  if (typeof value === 'string') return value.replace(/\{item\}/g, ctx.item);
  return value;
}

// Markdown stripped, and any clause that talks about Pest dropped: no generated PHP, Next.js or Deptrac file may mention it. The
// Node stacks keep every clause (`keepExpect`): a Vitest rule is about `expect(` on purpose.
export function becauseText(id, rule, { keepExpect = false } = {}) {
  const plain = rule
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const kept = plain.split(/(?<=[.;]) /).filter((clause) => keepExpect || !NOT_GENERATED.test(clause));
  return `${id}: ${kept.join(' ').replace(/;$/, '.')}`;
}

// Short names a fragment binds itself: `use` imports (or their aliases) and the types it declares.
function boundNames(code) {
  const names = new Set();
  for (const m of code.matchAll(/^use\s+(?:function\s+|const\s+)?([^;]+);/gm)) {
    const group = /^(.*?)\\\{(.*)\}$/s.exec(m[1]);
    for (const part of (group ? group[2] : m[1]).split(',')) {
      const alias = /\bas\s+(\w+)\s*$/i.exec(part);
      names.add(alias ? alias[1] : part.trim().split('\\').pop());
    }
  }
  for (const m of code.matchAll(/\b(?:class|interface|enum|trait)\s+(\w+)/g)) names.add(m[1]);
  return names;
}

// The fragment as a PHP file: `<?php` (a leading one of its own is dropped), its `declare(strict_types=1);` line when it has
// one (PHP wants it first), its first `namespace` line, `use` lines for the mapped short names it uses but neither
// imports nor declares, then the rest. Without them a short name resolves into the fragment's own namespace.
export function buildExample(fragment, imports) {
  let body = fragment.replace(/\r\n/g, '\n').replace(/^\s*<\?php[ \t]*\n?/, '');
  const declare = /^\s*declare\(\s*strict_types\s*=\s*1\s*\);[ \t]*\n?/.exec(body);
  if (declare) body = body.slice(declare[0].length);
  const namespace = /^namespace\s+[^;{\n]+;[ \t]*\n?/m.exec(body);
  if (namespace) body = body.replace(namespace[0], '');
  const bound = boundNames(body);
  const prelude = Object.entries(imports)
    .filter(([name]) => !bound.has(name) && new RegExp(`(?<![\\w\\\\$])${name}(?!\\w)`).test(body))
    .map(([name, fqcn]) => (fqcn.split('\\').pop() === name ? `use ${fqcn};` : `use ${fqcn} as ${name};`));
  return ['<?php', declare ? 'declare(strict_types=1);' : undefined, namespace ? namespace[0].trimEnd() : undefined, ...prelude, '', body]
    .filter((line) => line !== undefined).join('\n');
}

// The spec checks every tool shares. `entries` is the spec file's `entries`; `validate(id, value)` returns
// `{ problems, used, hasSpec }` for one entry, `used` being the names of the parameters its spec reads.
export function checkToolEntries({ tool, specFile, entries, tools, ids, duplicates, declared, validate }) {
  const problems = [];
  for (const [id, value] of Object.entries(entries)) {
    if (!ids.has(id)) {
      problems.push(`${id}: not an ID in the catalog`);
      continue;
    }
    if (!tools.has(id)) {
      problems.push(`${id}: the catalog entry has no ${tool} check`);
      continue;
    }
    const { problems: own, used, hasSpec } = validate(id, value);
    problems.push(...own);
    if (!hasSpec && !value.draft) problems.push(`${id}: needs a spec or a "draft" reason`);
    const given = value.proof_params ?? {};
    for (const name of used) {
      if (given[name] === undefined) problems.push(`${id}: proof_params has no value for parameter "${name}"`);
    }
    for (const name of Object.keys(given)) {
      if (declared[name] === undefined) problems.push(`${id}: proof_params names undeclared parameter "${name}"`);
    }
  }
  for (const id of duplicates) problems.push(`${id}: the catalog entry has two ${tool} checks, and kanon-compile reads one`);
  for (const id of tools.keys()) {
    if (!(id in entries)) problems.push(`${id}: has a ${tool} check but no key in ${specFile}`);
  }
  return problems;
}

// Every token in a spec value, split into the names that must be declared and the ones written inside a longer string.
export function tokenProblems(label, value, declared, used) {
  const problems = [];
  for (const token of embeddedTokens(value)) {
    problems.push(`${label}: {${token}} sits inside a longer string; write it as a whole list element`);
  }
  for (const token of tokensIn(value)) {
    if (declared[token] === undefined) problems.push(`${label}: {${token}} names undeclared parameter "${token}"`);
    else used.add(token);
  }
  return problems;
}

// A spec entry may say that another pack replaces it in a stack: `superseded_in: { "nestjs": "<ID>: <why>" }`. The entry is
// then left out of that stack's output, its clash check and the cross-check. `item` is the catalog item of the entry.
export function checkSuperseded(id, value, item) {
  if (value.superseded_in === undefined) return [];
  if (!isPlainObject(value.superseded_in) || Object.keys(value.superseded_in).length === 0) {
    return [`${id}: "superseded_in" must be an object of stack name to reason`];
  }
  return Object.entries(value.superseded_in).flatMap(([stack, why]) => {
    if (!Object.hasOwn(STACKS, stack)) return [`${id}: superseded_in names "${stack}", which is not a stack (${Object.keys(STACKS).join(', ')})`];
    if (typeof why !== 'string' || why.trim() === '') return [`${id}: superseded_in for ${stack} needs a reason`];
    if (!stacksOfItem(item).includes(stack)) return [`${id}: superseded_in names the ${stack} stack, which does not take this entry`];
    return [];
  });
}
export const isSuperseded = (value, stack) => typeof value?.superseded_in?.[stack] === 'string';

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const isStringList = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string');

export const hasClass = (code) => /\b(?:class|interface|enum|trait)\s+\w+/.test(code);

// One limit for every tool run of a proof (PHPStan, Deptrac, PHPArkitect), so a slow machine does not fail one and pass another.
export const TOOL_TIMEOUT_MS = 300_000;
export const timedOutText = (tool) => `${tool} timed out after ${TOOL_TIMEOUT_MS / 1000} s`;

// What a tool run left on stdout and stderr. A run killed at its timeout is a crash, so its partial stdout is dropped.
export function toolOutput(run) {
  if (run.error?.code === 'ETIMEDOUT') return { stdout: '', stderr: 'ETIMEDOUT' };
  return { stdout: run.stdout ?? '', stderr: `${run.stderr ?? ''}${run.error ? run.error.message : ''}` };
}

// A tool that crashed: the first line that says why.
export const MISSING_PHP = /env: php: No such file or directory|php: command not found|php: not found/i;
export function crashText(tool, bin, { stdout, stderr }) {
  const text = `${stderr}\n${stdout}`;
  if (MISSING_PHP.test(text)) return `php is missing or not on PATH (${tool} needs PHP 8.5 or newer)`;
  if (text.includes('ETIMEDOUT')) return timedOutText(tool);
  if (/ENOENT/.test(text)) return `vendor/bin/${bin} is missing: run "composer install --working-dir=kanon/kanon-compile"`;
  const line = text.split('\n').map((l) => l.trim()).find((l) => /error|exception|fatal/i.test(l));
  return line ?? `${tool} printed no report`;
}

// Whether `php -l` accepts the file text. Without php the answer is yes: the tool's own run then reports the crash.
const lintCache = new Map();
export function phpParses(code) {
  if (!lintCache.has(code)) lintCache.set(code, lint(code));
  return lintCache.get(code);
}

function lint(code) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-lint-'));
  try {
    writeFileSync(path.join(dir, 'Example.php'), code);
    const run = spawnSync('php', ['-l', path.join(dir, 'Example.php')], { encoding: 'utf8', timeout: TOOL_TIMEOUT_MS });
    return run.error !== undefined || run.status === 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Lints many file texts with one start of `php -l`, which costs far more than reading a file. Returns the texts php
// accepted. A text it did not accept is left out and gets a run of its own in `phpParses`, so only that single run can
// say that a text is broken.
export function lintAll(codes) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-lint-'));
  try {
    const files = new Map([...new Set(codes)].map((code, i) => [path.join(dir, `Example${i}.php`), code]));
    for (const [file, code] of files) writeFileSync(file, code);
    const run = spawnSync('php', ['-l', ...files.keys()], { encoding: 'utf8', timeout: TOOL_TIMEOUT_MS });
    const accepted = (run.stdout ?? '').split('\n').map((line) => /^No syntax errors detected in (.+)$/.exec(line)?.[1]);
    return accepted.filter((file) => files.has(file)).map((file) => files.get(file));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function rememberLinted(codes) {
  for (const code of codes) lintCache.set(code, true);
}
