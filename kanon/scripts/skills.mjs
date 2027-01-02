#!/usr/bin/env node
// Skill files: checks the front matter of every SKILL.md in the repo and that every path it can place leads to a file.
// An agent reads SKILL.md to learn which file to open, so a wrong path means that file is never read.
//
//   node kanon/scripts/skills.mjs check [--root <dir>] [--list]
//
// Plain node, no packages. `check` prints one line per problem and exits 1 if there is any. `--list` also prints
// every path-shaped word with what it resolved to, or why it was not checked.
import { isUtf8 } from 'node:buffer';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { posix } = path;

// https://agentskills.io/specification
const NAME_MAX = 64;
const DESCRIPTION_MAX = 1024;
const REQUIRED = ['name', 'description'];

const NOT_WALKED = new Set(['.git', 'node_modules', 'vendor', '.claude']);

// The first folder of a path from the repo root, and the other places those folders are read from.
const REPO_FOLDERS = ['kanon', 'playbooks', 'factory', 'planning', 'general', 'scheduled-tasks'];
const INSTALLED_FOLDERS = {
  '~/.agents/playbooks': 'playbooks',
  '<checkout>/playbooks': 'playbooks',
  '~/.claude/scheduled-tasks': 'scheduled-tasks',
};
// The folders skills are installed in. The next segment is a skill's name, wherever that skill sits in this repo.
const SKILL_CONTAINERS = ['<skills>', '.claude/skills', '~/.claude/skills'];
const OWN_FOLDERS = ['references', 'scripts'];

const STACK_SETS = 'playbooks/scripts/stack-sets.json';
const INSTALLED_KANON = 'kanon/standards-discovery/kanon';

const KNOWN_EXTENSION =
  /\.(?:md|mjs|cjs|js|jsx|mts|ts|tsx|py|sh|php|neon|json|jsonc|jsonl|ya?ml|toml|css|html|txt|csv|lock|tsbuildinfo)$/i;
// A file of this kind that is not found is a problem wherever the path starts.
const MUST_EXIST = /\.(?:md|mjs|py)$/i;
const RULE_FOLDER = /(?:^|\/)references(?:\/|$)/;
// Laravel projects have a folder of the same name, so in a path this word alone does not mean the skill.
const BOOTSTRAP = 'bootstrap';

// Files every project has. All other exceptions go in KNOWN_TOKENS.
const ANY_PROJECT = {
  'AGENTS.md': "the project's instructions",
  'CLAUDE.md': "the project's instructions",
  'CHANGELOG.md': "the project's changelog",
  'CONTRIBUTING.md': "the project's guide for contributors",
  'README.md': "the project's readme",
};

// Words that are right although the check cannot find their file: skill, then the exact word, then why. A path in
// place of the reason (`file(...)`) is for a file or folder of this repo, which must exist. It is needed when the text
// does not name the skill that holds the file, and for a short name such as `phpstan.json`: once that file is renamed,
// nothing else tells the name from a file of the project.
const file = (at) => ({ file: at });
const INSTALL_REFUSED = 'the installer writes it when it is refused';
const INSTALLED_SHA = 'the installer writes it into the installed skill';
const KNOWN_TOKENS = {
  bootstrap: {
    'Contexts.md': 'the end of `Architecture/Bounded Contexts.md`, a note in the brain',
    'examples/sample-product/': file('factory/event-model/examples/sample-product'),
    'Log.md': 'the end of `Ideas/Build Log.md`, a note in the brain',
    'index.md': "a file of the product's .ai/rules/",
    'j01.py': file('factory/event-model/examples/sample-product/j01.py'),
    'new-repo.py': 'a script of the stack template',
    'scripts/new-brain.py': 'a script of the brain template',
    'scripts/new-repo.py': 'a script of the stack template',
    'scripts/sync-rules.py': 'a script of the product',
    'scripts/sync-skills.py': 'a script of the Node template',
    'sync-rules.py': 'a script of the product',
    'wb_state.json': file('factory/event-model/examples/sample-product/wb_state.json'),
  },
  'brief-to-backlog': {
    '.claude/skills/vault-structure/scripts/check-structure.py': 'a skill of the brain',
    'Phases/Backlog.md': 'a note in the brain',
    'Product/Brief.md': 'a note in the brain',
    'pick-up.mjs': file('playbooks/scripts/pick-up.mjs'),
  },
  'brief-writer': {
    'Product/Brief.md': 'a note in the brain',
  },
  'event-model': {
    'examples/sample-product/': file('factory/event-model/examples/sample-product'),
    'wb_state.json': file('factory/event-model/examples/sample-product/wb_state.json'),
    'web.py': 'a script of the product',
  },
  'factory-onboard': {
    'scripts/lib/sizeBudget.ts': 'a file of the onboarded project',
    'scripts/size-budget.baseline.json': 'a file of the onboarded project',
    'scripts/size-budget.ts': 'a file of the onboarded project',
    'test/architectureRules.test.ts': 'a file of the onboarded project',
    'tests/setup.ts': 'a file of the onboarded project',
  },
  'factory-pickup': {
    '~/.agents/playbooks/.install-refused': INSTALL_REFUSED,
    'check-policy.py': file('kanon/standards-discovery/scripts/check-policy.py'),
    'pick-up.mjs': file('playbooks/scripts/pick-up.mjs'),
  },
  'factory-pickup-frontend': {
    '~/.agents/playbooks/.install-refused': INSTALL_REFUSED,
    'check-policy.py': file('kanon/standards-discovery/scripts/check-policy.py'),
    'pick-up.mjs': file('playbooks/scripts/pick-up.mjs'),
  },
  'factory-pickup-projects': {
    '~/.agents/playbooks/.install-refused': INSTALL_REFUSED,
    'check-policy.py': file('kanon/standards-discovery/scripts/check-policy.py'),
    'pick-up.mjs': file('playbooks/scripts/pick-up.mjs'),
  },
  'factory-pickup-tools': {
    '~/.agents/playbooks/.install-refused': INSTALL_REFUSED,
    'check-policy.py': file('kanon/standards-discovery/scripts/check-policy.py'),
    'pick-up.mjs': file('playbooks/scripts/pick-up.mjs'),
  },
  'factory-run': {
    '~/.agents/playbooks/.install-refused': INSTALL_REFUSED,
    'check-policy.py': file('kanon/standards-discovery/scripts/check-policy.py'),
    'install.mjs': file('playbooks/scripts/install.mjs'),
    'pick-up.mjs': file('playbooks/scripts/pick-up.mjs'),
  },
  'kanon-codebase-audit': {
    '<skill>/.installed-sha': INSTALLED_SHA,
    '~/.agents/playbooks/.install-refused': INSTALL_REFUSED,
    'family-routes.json': file('kanon/kanon-codebase-audit/references/family-routes.json'),
    'findings.mjs': file('kanon/kanon-pr-audit/scripts/findings.mjs'),
    'install.mjs': file('playbooks/scripts/install.mjs'),
  },
  'kanon-compile': {
    'deptrac.json': file('kanon/kanon-compile/deptrac.json'),
    'oxlint.json': file('kanon/kanon-compile/oxlint.json'),
    'phparkitect.json': file('kanon/kanon-compile/phparkitect.json'),
    'phpstan.json': file('kanon/kanon-compile/phpstan.json'),
    'stubs/*.php': file('kanon/kanon-compile/stubs'),
  },
  'kanon-drift': {
    'drift.md': 'the report the script writes',
  },
  'kanon-explain': {
    'explanations.md': 'the report the script writes',
    'families.json': file('kanon/catalog/families.json'),
  },
  'kanon-pr-audit': {
    '<skill>/.installed-sha': INSTALLED_SHA,
    '~/.agents/playbooks/.install-refused': INSTALL_REFUSED,
    'install.mjs': file('playbooks/scripts/install.mjs'),
  },
  'nestjs-kanon': {
    'plugins/nestjs/skills/nestjs-feature/references/structure.md': 'a file of nestjs/agent-skills',
    'structure.md': 'a file of nestjs/agent-skills',
  },
  'nextjs-kanon': {
    'add-ons/': file('kanon/nextjs-kanon/references/add-ons'),
    'overlays/': file('kanon/nextjs-kanon/references/overlays'),
  },
  'standards-discovery': {
    'add-ons/': file('kanon/nextjs-kanon/references/add-ons'),
    'catalog/': file('kanon/catalog'),
    'catalog/families.json': file('kanon/catalog/families.json'),
    'overlays/': file('kanon/nextjs-kanon/references/overlays'),
    'tests/UserTest.php': "an example file of the client's repo",
  },
};

// ---- the repo ------------------------------------------------------------------------------

// `paths` maps every file and folder to its kind. Lookups go through it and not through the file system, which
// ignores case on macOS.
export function buildIndex(root) {
  const paths = new Map([['.', 'folder']]);
  const walk = (folder) => {
    for (const entry of readdirSync(path.join(root, folder), { withFileTypes: true })) {
      if (NOT_WALKED.has(entry.name)) continue;
      const at = posix.join(folder, entry.name);
      paths.set(at, entry.isDirectory() ? 'folder' : 'file');
      if (entry.isDirectory()) walk(at);
    }
  };
  walk('.');
  const all = [...paths.keys()];
  const skills = all
    .filter((at) => posix.basename(at) === 'SKILL.md')
    .sort()
    .map((at) => {
      const dir = posix.dirname(at);
      const name = path.basename(path.resolve(root, dir));
      const inside = all.filter((x) => x.startsWith(`${dir}/`));
      return {
        file: at,
        dir,
        name,
        mention: new RegExp(`(?<![\\w-])${name}(?![\\w-])`),
        folders: inside.filter((x) => paths.get(x) === 'folder' && posix.dirname(x) === dir).map((x) => posix.basename(x)),
        // The `composer.json` of a test fixture is not the file a bare `composer.json` means.
        files: inside.filter((x) => paths.get(x) === 'file' && !/\/(?:tests|fixtures)\//.test(x)),
      };
    });
  const snapshot = paths.has(STACK_SETS)
    ? JSON.parse(readFileSync(path.join(root, STACK_SETS), 'utf8')).standardsDiscovery.snapshot
    : [];
  return { paths, skills, snapshot, anchors: sharedAnchors(skills), found: new Map() };
}

const isPattern = (name) => /[*<]/.test(name);

// `*` and `<name>` stand for any text within one segment.
function patternOf(name) {
  const source = name.replace(/<[^<>]*>|\*+|[^\w/]/g, (part) => {
    if (part[0] === '<' && part.length > 1) return '[^/]+';
    return part[0] === '*' ? '[^/]*' : `\\${part}`;
  });
  return new RegExp(`^${source}$`);
}

// An install holds only some folders of kanon/ under standards-discovery/kanon/.
function fromInstalledKanon(place, index) {
  if (place !== INSTALLED_KANON && !place.startsWith(`${INSTALLED_KANON}/`)) return place;
  const rest = place.slice(INSTALLED_KANON.length + 1);
  const copied = rest === '' || index.snapshot.some((dir) => `${rest}/`.startsWith(`${dir}/`) || dir.startsWith(`${rest}/`));
  return copied ? posix.join('kanon', rest) : undefined;
}

// The first path of the repo that `place` (a path from the repo root, or a pattern) names.
function find(place, index) {
  if (!index.found.has(place)) {
    const wanted = fromInstalledKanon(posix.normalize(place).replace(/\/$/, ''), index);
    let hit;
    if (wanted !== undefined && isPattern(wanted)) {
      const pattern = patternOf(wanted);
      hit = [...index.paths.keys()].find((x) => pattern.test(x));
    } else if (index.paths.has(wanted)) hit = wanted;
    if (place.endsWith('/') && index.paths.get(hit) !== 'folder') hit = undefined;
    index.found.set(place, hit);
  }
  return index.found.get(place);
}

// ---- front matter ----------------------------------------------------------------------------

// YAML reads these as something other than text.
const NOT_TEXT =
  /^(?:true|false|yes|no|on|off|y|n|null|~|[-+]?(?:\d[\d_,]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:e[-+]?\d+)?|0x[\da-f_]+|0o?[0-7_]+|0b[01_]+|[-+]?\.inf|\.nan|\d+(?::\d\d?)+(?:\.\d*)?|\d{4}-\d\d?-\d\d?(?:[Tt\s].*)?)$/i;

const KEY = /^([A-Za-z_][\w-]*):(\s*)(.*)$/;

// YAML has two space characters, the plain space and the tab. JavaScript's \s and trim() also match the others, such
// as U+00A0. YAML reads those as text or as a line break, and rejects control characters, U+FFFE and U+FFFF.
const STRANGE = /(?![ \t])[\s\p{Cc}\uFFFE\uFFFF]/gu;

const UNREAD_ESCAPE = 'a double-quoted value has an escape or a tab this check does not read';

function readPlain(value) {
  if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(value)) return { problem: `a plain value starts with "${value[0]}"; quote it` };
  if (/:(?:\s|$)/.test(value)) return { problem: 'a plain value contains ": "; quote it' };
  if (/\s#/.test(value)) return { problem: 'a plain value contains " #", which starts a comment; quote it' };
  return { value };
}

// A list on one line, such as `[Read, Bash(git status)]`.
const isPlainList = (value) => /^\[.*\]$/.test(value) && value.slice(1, -1).split(',').every((item) => /^\s*\w[\w*.()/ -]*$/.test(item));

function readQuoted(value) {
  const single = value[0] === "'";
  if (!(single ? /^'(?:[^']|'')*'$/ : /^"(?:[^"\\]|\\.)*"$/).test(value)) {
    return { problem: 'the value must end at its closing quote, on the same line' };
  }
  if (single) return { value: value.slice(1, -1).replaceAll("''", "'") };
  // JSON reads a pair of surrogate escapes, such as \ud83d\ude00, as one character. YAML rejects both.
  if (/\\ud[89a-f]/i.test(value.replaceAll('\\\\', ''))) return { problem: UNREAD_ESCAPE };
  try {
    return { value: JSON.parse(value) };
  } catch {
    return { problem: UNREAD_ESCAPE };
  }
}

// `lines` is every line below the header that is blank or indented.
function readBlock(header, lines) {
  const first = lines.findIndex((line) => line.trim() !== '');
  if (first === -1) return { value: '' };
  const indent = lines[first].match(/^ */)[0].length;
  const texts = [];
  for (const [i, line] of lines.entries()) {
    const blank = line.trim() === '';
    const spaces = line.match(/^ */)[0].length;
    if (blank ? spaces > indent : spaces < indent || (header[0] === '>' && spaces > indent)) {
      return { problem: 'indented differently from the first line of its block', offset: i };
    }
    texts.push(line.slice(indent));
  }
  while (texts.at(-1) === '') texts.pop();
  let value = texts.join('\n');
  // Folding: one line break is a space, and every blank line after it is a line break.
  if (header[0] === '>') value = value.replace(/^\n+|(?<!\n)\n(\n*)/g, (all, blanks) => (blanks === undefined ? all : blanks || ' '));
  return { value: header.endsWith('-') ? value : `${value}\n` };
}

// Finds the map or list that an entry with this indent belongs to, or opens a new one under a key or dash with no value.
// A list may have the same indent as the key above it. Returns undefined when no open level has this indent.
function levelFor(levels, indent, isList) {
  while (levels.at(-1).indent > indent) levels.pop();
  if (!isList && levels.at(-1).isList && levels.at(-2).indent === indent) levels.pop();
  const top = levels.at(-1);
  if (top.indent === indent && top.isList === isList) return top;
  if (!top.open || (top.indent === indent && !isList)) return undefined;
  top.open = false;
  levels.push({ indent, isList, keys: new Map() });
  return levels.at(-1);
}

// Reads the part of YAML these files use: `key: text`, quoted text, the block forms > >- | |-, comment lines, and maps
// and lists nested under a key. Anything else is a problem, because a guess here could differ from what the agent's
// YAML parser reads, and one line it cannot read costs the whole front matter. `name` and `description` must be text.
// Returns the fields, the problems, and the number of lines the front matter takes.
function readFrontMatter(lines) {
  const problems = [];
  const fields = new Map();
  const strange = new Set();
  const add = (line, text) => {
    if (!strange.has(line)) problems.push({ line, text: `front matter: ${text}` });
  };
  if (lines[0] !== '---') {
    add(1, 'line 1 must be exactly "---"');
    return { problems, fields, end: 0 };
  }
  const close = lines.indexOf('---', 1);
  if (close === -1) {
    add(1, 'it is not closed by a line "---"');
    return { problems, fields, end: 0 };
  }
  // Such a character is the only problem reported for its line. The line is then read as if it were a plain space.
  lines = lines.slice(0, close).map((line, i) => {
    const [found] = line.match(STRANGE) ?? [];
    if (found === undefined) return line;
    const code = found.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    add(i + 1, `the character U+${code}, which YAML does not read as a space; use a plain space or remove it`);
    strange.add(i + 1);
    return line.replace(STRANGE, ' ');
  });
  const levels = [{ indent: 0, isList: false, keys: fields }];
  for (let i = 1; i < close; i++) {
    const line = lines[i];
    if (/^ *(?:#.*)?$/.test(line)) continue;
    const at = i + 1;
    if (/^ *\t/.test(line)) {
      add(at, 'a tab in the indentation');
      continue;
    }
    if (/^ *(?:- +)*- *\t/.test(line)) {
      add(at, 'a tab after the dash of a list item; use only spaces after the dash');
      continue;
    }
    let indent = line.match(/^ */)[0].length;
    let value = line.slice(indent).trimEnd();
    let level;
    do {
      const dash = value.match(/^-(?: +|$)/)?.[0];
      level = levelFor(levels, indent, dash !== undefined);
      if (level === undefined || dash === undefined) break;
      level.open = true;
      indent += dash.length;
      value = value.slice(dash.length);
    } while (/^(?:-|[A-Za-z_][\w-]*:)(?:\s|$)/.test(value));
    if (level === undefined) {
      add(at, 'cannot read this line; it is indented in a way that fits no key or list above it');
      continue;
    }
    const field = { line: at };
    let key;
    if (!level.isList) {
      let gap;
      [, key, gap, value] = value.match(KEY) ?? [];
      if (key === undefined) {
        add(at, 'cannot read this line; use "key: value", quoted text, or a block that starts with > >- | or |-');
        continue;
      }
      if (level.keys.has(key)) add(at, `the key \`${key}\` is there twice`);
      level.keys.set(key, field);
      if (gap === '' && value !== '') {
        add(at, `a space after the colon of \`${key}\` is missing`);
        continue;
      }
    }
    const mustBeText = level.keys === fields && REQUIRED.includes(key);
    level.open = value === '' && !mustBeText;
    let read;
    if (level.open) read = {};
    else if (value === '') read = { problem: `\`${key}\` has no value` };
    else if (/^[>|]-?$/.test(value)) {
      const start = i + 1;
      while (i + 1 < close && (/^\s*$|^ *\t/.test(lines[i + 1]) || lines[i + 1].match(/^ */)[0].length > level.indent)) i++;
      const block = lines.slice(start, i + 1);
      const tab = block.findIndex((text) => /^ *\t/.test(text));
      read = tab === -1 ? readBlock(value, block) : { problem: 'a tab in the indentation', offset: tab };
      if (read.offset !== undefined) read.line = start + read.offset + 1;
    } else if (/^[>|]/.test(value)) read = { problem: `the block header "${value}" is not one of > >- | |-` };
    else if (!mustBeText && isPlainList(value)) read = {};
    else if (mustBeText && NOT_TEXT.test(value)) {
      read = { problem: `YAML reads ${value} as a number, date, boolean or null, not as text; quote it` };
    } else read = /^['"]/.test(value) ? readQuoted(value) : readPlain(value);
    if (read.problem !== undefined) add(read.line ?? at, read.problem);
    field.value = read.value;
  }
  return { problems, fields, end: close + 1 };
}

function checkFields(fields, skill) {
  const problems = [];
  for (const key of REQUIRED) {
    if (!fields.has(key)) problems.push({ line: 1, text: `front matter: \`${key}\` is missing` });
    else if (fields.get(key).value?.trim() === '') problems.push({ line: fields.get(key).line, text: `front matter: \`${key}\` is empty` });
  }
  const { value: name, line: nameLine } = fields.get('name') ?? {};
  if (name?.trim()) {
    const wrong = [];
    if (name !== skill.name) wrong.push(`is not the name of its folder, "${skill.name}"`);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
      wrong.push('must be lowercase letters, digits and single hyphens, with no hyphen at either end');
    }
    if ([...name].length > NAME_MAX) wrong.push(`has ${[...name].length} characters, more than ${NAME_MAX}`);
    if (wrong.length > 0) problems.push({ line: nameLine, text: `front matter: \`name\` "${name}" ${wrong.join('; ')}` });
  }
  const { value: description, line: descriptionLine } = fields.get('description') ?? {};
  const length = [...(description ?? '')].length;
  if (length > DESCRIPTION_MAX) {
    problems.push({ line: descriptionLine, text: `front matter: \`description\` has ${length} characters, more than ${DESCRIPTION_MAX}` });
  }
  return problems;
}

// ---- blocks and tokens -------------------------------------------------------------------------

const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/;

// The block number of every line. A block is the front matter, one table row, one list item, one heading, one
// fenced block or one paragraph.
function blocksOf(lines, frontMatterEnd) {
  const blocks = lines.map((_, i) => (i < frontMatterEnd ? 0 : undefined));
  let block = 0;
  let fence;
  let alone = true; // the next line starts a block
  let inTable = false;
  for (let i = frontMatterEnd; i < lines.length; i++) {
    const line = lines[i].replace(/^\s*(?:>\s?)+/, '');
    if (fence !== undefined) {
      blocks[i] = block;
      const close = line.trim();
      if (close.startsWith(fence) && close.replaceAll(fence[0], '') === '') {
        fence = undefined;
        alone = true;
      }
      continue;
    }
    if (line.trim() === '') {
      alone = true;
      inTable = false;
      continue;
    }
    fence = line.match(/^\s*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}(?=[^`]*$)|~{3,})/)?.[1];
    if (DELIMITER_ROW.test(line)) inTable = true;
    const heading = /^\s*#{1,6}\s/.test(line);
    if (alone || inTable || heading || fence !== undefined || /^\s*(?:[-*+]|\d+[.)])\s/.test(line)) block++;
    blocks[i] = block;
    alone = heading;
  }
  return blocks;
}

const URL_SOURCE = '[a-z][a-z0-9+.-]*:\\/\\/(?:<[^<>\\s]*>|[^\\s<>"\'`)\\]|])*';
// `<skill dir>` is one part of a word. `<a href="x">`, `<kanon/catalog folder>` and `<file.md>` are not, so the path in
// them is read. Braces and brackets stay in the word they are part of, so it leads nowhere and is reported.
const PLACEHOLDER = '<(?!br>)[a-z](?:[^<>"\'=`|./\\n]|\\n(?!\\s*\\n)){0,60}>';
const WORD_SOURCE =
  `(?:${PLACEHOLDER}|\\{[^{}\\s"']*,[^{}\\s"']*\\}|(?<=\\/)\\[[^\\]\\s]*\\]|(?<=\\/)\\([^)\\s]*\\)|[\\p{L}\\p{N}_.+~@$%#*?!:^\\\\/-])+`;
const WORDS = new RegExp(`(${URL_SOURCE})|${WORD_SOURCE}`, 'giu');
const AT_COMMIT = /^(?:<(?:base|head|commit|sha|ref)[^<>]*>|HEAD|origin\/[\w.-]+):(?=.*[/.])/;

const hasExtension = (word) => KNOWN_EXTENSION.test(word);
const isPathShaped = (word) => (word.includes('/') && /[\p{L}\p{N}*<]|\.\./u.test(word)) || hasExtension(word);

// Drops what surrounds a path: punctuation, emphasis, `./` and `#anchor`. Returns [start, end] within the word.
function trim(word) {
  const lead = word.match(/^(?:\*+(?=[\p{L}\p{N}<@~]|\.\.?\/)|~~|!)*(?:\.\/)*/u)[0].length;
  const text = word
    .slice(lead)
    .replace(/#.*$/s, '')
    .replace(/(?<=\.[a-z][a-z0-9]*)(?!\.\*$)[.!?\\~*_]+$/i, '')
    .replace(/(?<=[^/.*])[.!?\\~]+$/, '')
    .replace(/(?<=\/)\.{3,}$/, '');
  return [lead, lead + text.length];
}

// Every path-shaped word of the text: { path, start, end, line }, and `skip` for one that needs no lookup.
function tokensOf(text) {
  const tokens = [];
  let line = 1;
  let seen = 0;
  const add = (start, end, skip) => {
    for (; seen < start; seen++) if (text[seen] === '\n') line++;
    const word = text.slice(start, end).replace(/\s+/g, ' ');
    if (isPathShaped(word)) tokens.push({ path: word, start, end, line, skip });
  };
  for (const { 0: word, 1: url, index } of text.matchAll(WORDS)) {
    if (url !== undefined) add(index, index + url.length, 'a URL');
    else if (AT_COMMIT.test(word)) add(index + trim(word)[0], index + trim(word)[1], 'a path at a git commit');
    else {
      let at = index;
      for (const part of word.split(':')) {
        const [start, end] = trim(part);
        add(at + start, at + end);
        at += part.length + 1;
      }
    }
  }
  return tokens;
}

// ---- resolving -------------------------------------------------------------------------------

const RUN_OUTPUT = /^<(?:scratch|work|brain|brain root|repo|checkout|root)>/;

function outsideTheRepo(word) {
  if (RUN_OUTPUT.test(word)) return "a folder on the user's machine or of the run";
  if (word.startsWith('~/')) return "a path on the user's machine";
  if (/^\.[^./]/.test(word)) return word.includes('/') ? 'a dot folder of the audited project' : 'a file extension or a dot file';
  if (/^@[\w-]+\//.test(word)) return 'an npm scope';
  return undefined;
}

// True when one inserted, deleted, changed or swapped character, or only the case, separates the two.
function isTypoOf(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  if (a.toLowerCase() === b.toLowerCase()) return true;
  let i = 0;
  while (a[i] === b[i]) i++;
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    a.slice(i) === b.slice(i + 1) ||
    a.slice(i + 1) === b.slice(i) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}

// Anchors are the starts of a path that must lead to a file, each with the repo folders it stands for.
const addAnchor = (anchors, start, dir) => anchors.set(start, [...(anchors.get(start) ?? []), dir]);

function sharedAnchors(skills) {
  const anchors = new Map();
  for (const folder of REPO_FOLDERS) addAnchor(anchors, folder, folder);
  for (const [start, folder] of Object.entries(INSTALLED_FOLDERS)) addAnchor(anchors, start, folder);
  for (const { name, dir } of skills) {
    if (name !== BOOTSTRAP) addAnchor(anchors, name, dir);
    for (const container of SKILL_CONTAINERS) addAnchor(anchors, `${container}/${name}`, dir);
    if (name === 'kanon-pr-audit') addAnchor(anchors, '<pr-skill>', dir);
  }
  return anchors;
}

// The anchors that depend on the text around a word: the skill's own folders and those of the skills named there.
function ownAnchors(owners) {
  const anchors = new Map();
  const { dir } = owners[0];
  addAnchor(anchors, '..', posix.dirname(dir));
  addAnchor(anchors, '<skill>', dir);
  addAnchor(anchors, '<skill dir>', dir);
  for (const owner of owners) {
    for (const folder of new Set([...OWN_FOLDERS, ...owner.folders])) addAnchor(anchors, folder, `${owner.dir}/${folder}`);
  }
  return anchors;
}

// The word up to its first, second and third slash.
function startsOf(word) {
  const segments = word.split('/', 3);
  return segments.map((_, i) => segments.slice(0, i + 1).join('/'));
}

// The repo paths an anchored word can mean, or undefined when it has no anchor.
function placesOf(word, anchors, index) {
  for (const start of startsOf(word).reverse()) {
    const dirs = [...(anchors.get(start) ?? []), ...(index.anchors.get(start) ?? [])];
    if (dirs.length > 0) return dirs.map((dir) => dir + word.slice(start.length));
  }
  const container = SKILL_CONTAINERS.find((x) => word.startsWith(`${x}/`) && word !== `${x}/`);
  if (container === undefined) return undefined;
  const name = word.slice(container.length + 1).split('/')[0];
  const rest = word.slice(container.length + 1 + name.length);
  const pattern = patternOf(name);
  return index.skills.filter((skill) => pattern.test(skill.name)).map((skill) => skill.dir + rest);
}

function misspeltAnchor(word, anchors, index) {
  const starts = startsOf(word);
  // `.factory/` is a folder of the project, one character away from this repo's `factory/`.
  if (starts[0] === '.factory') return undefined;
  return [...anchors.keys(), ...index.anchors.keys(), ...SKILL_CONTAINERS].find(
    (anchor) => anchor.length > 4 && isTypoOf(starts[anchor.split('/').length - 1] ?? '', anchor)
  );
}

const misspeltEntry = (word, skill) =>
  Object.entries(KNOWN_TOKENS[skill.name] ?? {}).find(([known, why]) => why.file !== undefined && isTypoOf(word, known))?.[0];

const resolved = (target) => ({ state: 'resolved', detail: target });
const skipped = (reason) => ({ state: 'skipped', detail: reason });
const problem = (word, why) => ({
  state: 'problem',
  detail: `\`${word}\` ${why}. Fix the path, name the skill that holds the file next to it, or add an entry to KNOWN_TOKENS in kanon/scripts/skills.mjs`,
});

function resolveBareName(word, owners, runFiles) {
  if (isPattern(word) && !MUST_EXIST.test(word)) return skipped('a pattern without a folder');
  const files = owners.flatMap((owner) => owner.files);
  const pattern = patternOf(word);
  const hit = files.find((x) => pattern.test(posix.basename(x)));
  if (hit !== undefined) return resolved(hit);
  if (runFiles.has(word)) return skipped('a file the run writes');
  if (/\.config\.mjs$/i.test(word)) return skipped('a config file of the project');
  const near = files.map((x) => posix.basename(x)).find((name) => isTypoOf(word, name)) ?? misspeltEntry(word, owners[0]);
  if (near !== undefined) return problem(word, `is no file; did you mean \`${near}\``);
  if (MUST_EXIST.test(word)) return problem(word, 'is no file of this skill or of a skill named in the same row, item or paragraph');
  return skipped('a file name that no skill named here has');
}

// Every word ends in one state: resolved, skipped with a reason, or problem.
function resolve(word, context, index) {
  const { owners, anchors, runFiles } = context;
  const [skill] = owners;
  const known = KNOWN_TOKENS[skill.name]?.[word] ?? ANY_PROJECT[word];
  if (typeof known === 'string') return skipped(known);
  if (known !== undefined) {
    return index.paths.has(known.file) ? resolved(known.file) : problem(word, `stands for ${known.file}, which does not exist`);
  }
  if (word.startsWith('^')) return skipped('a regular expression');
  // `@references/x.md` is an import and `_references/x.md_` is emphasis.
  if (/^[@_]/.test(word) && placesOf(word.slice(1), anchors, index) !== undefined) return resolve(word.slice(1), context, index);

  if (word === 'scripts/' && !owners.some((owner) => owner.folders.includes('scripts'))) return skipped('a folder of the project');

  const places = placesOf(word, anchors, index);
  if (places !== undefined) {
    const hit = places.map((place) => find(place, index)).find((x) => x !== undefined);
    if (hit !== undefined) return resolved(hit);
    return problem(word, places.length > 0 ? `leads to no file or folder (looked for ${places.join(', ')})` : 'names no skill of this repo');
  }
  if (SKILL_CONTAINERS.includes(word.replace(/\/$/, ''))) return skipped('the folder skills are installed in');
  if (!word.includes('/') && !word.startsWith('.')) return resolveBareName(word, owners, runFiles);

  const near = misspeltAnchor(word, anchors, index) ?? misspeltEntry(word, skill);
  if (near !== undefined) return problem(word, `leads to no file or folder; did you mean \`${near}\``);
  if (RUN_OUTPUT.test(word)) return skipped(outsideTheRepo(word));
  const named = index.skills.find(({ name }) => name !== BOOTSTRAP && word.split('/').slice(1).includes(name));
  // `/php-kanon` is a command, not a path.
  if (named !== undefined && word !== `/${named.name}`) return problem(word, `names the skill ${named.name} but does not lead to it`);
  if (word.startsWith('/') && word.lastIndexOf('/') > 0 && placesOf(word.slice(1), anchors, index) !== undefined) return problem(word, 'starts with "/"');
  const outside = outsideTheRepo(word);
  if (outside !== undefined) return skipped(outside);
  if (MUST_EXIST.test(word) || RULE_FOLDER.test(word)) return problem(word, 'leads to no file or folder');
  return skipped('not known to be a path of this repo');
}

// The skills a block names in its words. A name inside a path does not count: `../php-kanon/references/a.md` says
// nothing about where a `b.md` beside it is.
function namedIn(text, tokens, skill, index) {
  let words = '';
  let at = 0;
  for (const { start, end } of tokens) {
    words += `${text.slice(at, start)} `;
    at = end;
  }
  words += text.slice(at);
  return index.skills.filter(({ name, mention }) => name !== skill.name && mention.test(words));
}

// ---- one skill -----------------------------------------------------------------------------------

// Checks the text of one SKILL.md. `tokens` holds every path-shaped word with its state and the reason.
export function checkSkill(text, skill, index) {
  const lines = text.split('\n');
  const frontMatter = readFrontMatter(lines);
  const problems = [...frontMatter.problems, ...checkFields(frontMatter.fields, skill)];

  const blocks = blocksOf(lines, frontMatter.end);
  const lineStarts = [0];
  for (const line of lines) lineStarts.push(lineStarts.at(-1) + line.length + 1);
  const tokens = tokensOf(text);
  // A text that writes `<scratch>/report.md` may call it `report.md` after that.
  const runFiles = new Set(tokens.filter((token) => /^<(?:scratch|work)>\//.test(token.path)).map((token) => posix.basename(token.path)));
  const contexts = new Map();
  for (const token of tokens) {
    const block = blocks[token.line - 1];
    if (!contexts.has(block)) {
      const from = lineStarts[blocks.indexOf(block)];
      const to = lineStarts[blocks.lastIndexOf(block) + 1];
      const inBlock = tokens
        .filter(({ start }) => start >= from && start < to)
        .map(({ start, end }) => ({ start: start - from, end: end - from }));
      const owners = [skill, ...namedIn(text.slice(from, to), inBlock, skill, index)];
      contexts.set(block, { owners, anchors: ownAnchors(owners), runFiles });
    }
    Object.assign(token, token.skip === undefined ? resolve(token.path, contexts.get(block), index) : skipped(token.skip));
    if (token.state === 'problem') problems.push({ line: token.line, text: token.detail });
  }
  return { problems: problems.sort((a, b) => a.line - b.line), tokens };
}

// The first line with a byte that is not UTF-8, or 0. Node reads such a byte as U+FFFD, and a YAML parser rejects it.
function lineNotUtf8(bytes) {
  if (isUtf8(bytes)) return 0;
  return bytes.toString('latin1').split('\n').findIndex((line) => !isUtf8(Buffer.from(line, 'latin1'))) + 1;
}

function checkRepo(root) {
  const index = buildIndex(root);
  const problems = [];
  if (index.skills.length === 0) return { problems: [`${root}: no SKILL.md found`], skills: [], tokens: [] };
  const tokens = [];
  for (const skill of index.skills) {
    const bytes = readFileSync(path.join(root, skill.file));
    const badLine = lineNotUtf8(bytes);
    if (badLine > 0) problems.push(`${skill.file}:${badLine}: not valid UTF-8`);
    const result = checkSkill(bytes.toString('utf8'), skill, index);
    for (const { line, text } of result.problems) problems.push(`${skill.file}:${line}: ${text}`);
    tokens.push(...result.tokens.map((token) => ({ ...token, skill })));
    for (const word of Object.keys(KNOWN_TOKENS[skill.name] ?? {})) {
      if (!result.tokens.some((token) => token.path === word)) {
        problems.push(`${skill.file}:1: \`${word}\` is not in this file any more; remove its entry from KNOWN_TOKENS in kanon/scripts/skills.mjs`);
      }
    }
  }
  return { problems, skills: index.skills, tokens };
}

// ---- command -------------------------------------------------------------------------------------

function parseArgs([command, ...rest]) {
  if (command !== 'check') return undefined;
  const options = { root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), list: false };
  while (rest.length > 0) {
    const option = rest.shift();
    if (option === '--list') options.list = true;
    else if (option === '--root' && rest.length > 0) options.root = path.resolve(rest.shift());
    else return undefined;
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  if (options === undefined) {
    console.error('usage: skills.mjs check [--root <dir>] [--list]');
    return 2;
  }
  try {
    const { problems, skills, tokens } = checkRepo(options.root);
    if (options.list) {
      for (const { skill, line, state, path: word, detail } of tokens) {
        if (state === 'resolved') console.log(`${skill.file}:${line}: resolved ${word} -> ${detail}`);
        if (state === 'skipped') console.log(`${skill.file}:${line}: skipped ${word}: ${detail}`);
      }
    }
    for (const line of problems) console.log(line);
    if (problems.length > 0) return 1;
    const count = tokens.filter((token) => token.state === 'resolved').length;
    console.log(`skills ok: ${skills.length} skills, ${count} paths checked, ${tokens.length - count} skipped (--list shows them)`);
    return 0;
  } catch (error) {
    console.log(error.message);
    return 1;
  }
}

// Without import.meta.main (Node before 22.18 and 24.2) the check would exit 0 having checked nothing.
if (import.meta.main === undefined) {
  console.error('skills.mjs needs a Node where import.meta.main exists (Node >= 22.18 or >= 24.2).');
  process.exitCode = 2;
} else if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
