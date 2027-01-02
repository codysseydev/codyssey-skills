// Option sets for lint rules that several spec entries set for overlapping files.
//
// An Oxlint override REPLACES the options of a rule, it does not merge them. So a file that two entries both
// constrain needs one option set that holds both. This module works out, for one rule, a base setting and an ordered
// list of overrides such that for every path the last matching override (else the base) equals the merge of exactly
// the contributions that apply to that path. It has two parts: exact glob intersection, and the planner that uses it.
// Nothing here knows a tool or a stack, so the Vue and Nuxt stacks reuse it as it is.

// ---- globs -------------------------------------------------------------------------------

// The syntax that is supported: literals, `*`, `?`, `**` as a whole segment and `{a,b}`. A glob without a slash
// matches at any depth (`*.test.ts` is `**/*.test.ts`), `**/x` also matches x at the root, and `dir/**` matches the
// files below dir at any depth. Measured on Oxlint 1.94.0.
export class GlobError extends Error {}

const UNSUPPORTED = /[[\]!\\()]/;
const BRACE_LIMIT = 64;

export function expandBraces(glob) {
  const inner = /\{([^{}]*)\}/.exec(glob);
  if (!inner) {
    if (/[{}]/.test(glob)) throw new GlobError(`${glob} has an unbalanced brace`);
    return [glob];
  }
  const out = inner[1].split(',').flatMap((alt) => expandBraces(glob.slice(0, inner.index) + alt + glob.slice(inner.index + inner[0].length)));
  if (out.length > BRACE_LIMIT) throw new GlobError(`${glob} expands to more than ${BRACE_LIMIT} globs`);
  return out;
}

// A glob as its normal forms: one list of segments per brace alternative. `**` is the only segment that matches
// several segments, and a trailing `**` becomes `**`, `*` because it matches files, never the folder itself.
export function parseGlob(glob) {
  if (typeof glob !== 'string' || glob === '') throw new GlobError('a glob must be a non-empty string');
  if (/[[\]]/.test(glob)) throw new GlobError(`${glob} uses brackets, and Oxlint reads [id] as a character class, so it does not match a folder named [id]; use * for that segment`);
  if (UNSUPPORTED.test(glob)) throw new GlobError(`${glob} uses glob syntax that is not supported (only *, ?, ** as a whole segment and {a,b})`);
  checkBraces(glob);
  // A leading `./` anchors a glob without a slash to the root, which is the only way to write "the root only".
  const anchored = glob.startsWith('./');
  const body = anchored ? glob.slice(2) : glob;
  return [...new Set(expandBraces(body).map((alt) => {
    if (alt === '' || alt.startsWith('/') || alt.endsWith('/') || alt.includes('//')) throw new GlobError(`${glob} has an empty path segment`);
    let segments = alt.split('/');
    for (const segment of segments) {
      if (segment === '.' || segment === '..') throw new GlobError(`${glob} has a "${segment}" segment`);
      if (segment.includes('**') && segment !== '**') throw new GlobError(`${glob} has ** inside a segment (it must be a whole segment)`);
    }
    if (!anchored && segments.length === 1 && segments[0] !== '**') segments = ['**', ...segments];
    if (segments.at(-1) === '**') segments.push('*');
    return segments.filter((s, i) => !(s === '**' && segments[i - 1] === '**')).join('/');
  }))].map((text) => text.split('/'));
}

// Oxlint 1.94.0 does not read `**` inside braces as several segments, and it anchors a brace glob as a whole when an
// alternative has a slash. So braces hold alternatives of one segment part, or all of them have a slash.
function checkBraces(glob) {
  if (/\{[^{}]*\{|\}[^{}]*\}/.test(glob)) throw new GlobError(`${glob} has nested braces, which Oxlint does not read as alternatives of alternatives; write separate list items`);
  const groups = [...glob.matchAll(/\{([^{}]*)\}/g)];
  const outside = glob.replace(/\{[^{}]*\}/g, '');
  for (const [, inner] of groups) {
    const alternatives = inner.split(',');
    if (alternatives.some((alt) => alt.includes('**'))) {
      throw new GlobError(`${glob} has ** inside braces, which Oxlint does not read as several folders; write separate list items`);
    }
    const slashes = alternatives.map((alt) => alt.includes('/'));
    if (!outside.includes('/') && slashes.some(Boolean) && !slashes.every(Boolean)) {
      throw new GlobError(`${glob} has braces with alternatives that do and do not hold a slash, and Oxlint anchors the whole glob when one does; write separate list items`);
    }
  }
}

// A region as the glob to write: `x/**/*` is `x/**` and `**/*` is `**`. One segment that is no `**` is the root only, and a
// glob without a slash would match at any depth, so it gets `./` in front.
const textOf = (segments) => {
  const text = segments.join('/').replace(/^\*\*\/\*$/, '**').replace(/\/\*\*\/\*$/, '/**');
  return segments.length === 1 && segments[0] !== '**' ? `./${text}` : text;
};

// Union of the per-branch results, without repeats.
const union = (...lists) => [...new Set(lists.flat())];

// The intersection of two token lists as a list of strings. `star` matches zero or more tokens; `join` glues a token
// to the rest of a result; `both` says what two single tokens intersect to (a list, empty when they are disjoint).
// I(star.A, star.B) = star.(I(A, star.B) or I(star.A, B)).
function intersector({ star, both, join, end }) {
  return (a, b) => {
    const memo = new Map();
    const go = (i, j) => {
      const key = i * (b.length + 1) + j;
      if (memo.has(key)) return memo.get(key);
      const x = a[i];
      const y = b[j];
      let out;
      if (x === undefined && y === undefined) out = [end];
      else if (x === undefined) out = y === star ? go(i, j + 1) : [];
      else if (y === undefined) out = x === star ? go(i + 1, j) : [];
      else if (x === star && y === star) out = [...go(i + 1, j), ...go(i, j + 1)].map((rest) => join(star, rest));
      else if (x === star) out = [...go(i + 1, j), ...go(i, j + 1).map((rest) => join(y, rest))];
      else if (y === star) out = [...go(i, j + 1), ...go(i + 1, j).map((rest) => join(x, rest))];
      else out = both(x, y).flatMap((token) => go(i + 1, j + 1).map((rest) => join(token, rest)));
      out = union(out);
      memo.set(key, out);
      return out;
    };
    return go(0, 0);
  };
}

// Inside a segment: tokens are characters, `*` is the star and `?` matches one character.
const intersectSegments = intersector({
  star: '*',
  end: '',
  join: (token, rest) => (token === '*' ? (rest.startsWith('*') ? rest : `*${rest}`) : `${token}${rest}`),
  both: (x, y) => (x === '?' ? [y] : y === '?' || x === y ? [x] : []),
});
const segmentIntersection = (a, b) => intersectSegments([...a], [...b]);

// Over the segments of a path: `**` is the star.
const intersectPaths = intersector({
  star: '**',
  end: '',
  join: (token, rest) => (rest === '' ? token : token === '**' && (rest === '**' || rest.startsWith('**/')) ? rest : `${token}/${rest}`),
  both: segmentIntersection,
});

// The files that match one of `as` and one of `bs`, as normal forms: glob texts whose segments the planner can feed back
// in. Each side is a list of normal forms (`parseGlob` joined).
export function intersectNormal(as, bs) {
  const split = (text) => text.split('/');
  return union(as.flatMap((a) => bs.flatMap((b) => intersectPaths(split(a), split(b)))));
}

// The same as globs to write, in display form.
export const intersectGlobs = (as, bs) => intersectNormal(as, bs).map((text) => textOf(text.split('/')));

// Whether a path (slashes, no leading slash) is matched by the glob, by the same model as `intersectGlobs`.
export function globMatches(glob, file) {
  const parts = file.split('/');
  const segmentMatches = (pattern, text) => {
    const go = (i, j) => {
      if (i === pattern.length) return j === text.length;
      if (pattern[i] === '*') return go(i + 1, j) || (j < text.length && go(i, j + 1));
      return j < text.length && (pattern[i] === '?' || pattern[i] === text[j]) && go(i + 1, j + 1);
    };
    return go(0, 0);
  };
  return parseGlob(glob).some((segments) => {
    const go = (i, j) => {
      if (i === segments.length) return j === parts.length;
      if (segments[i] === '**') return go(i + 1, j) || (j < parts.length && go(i, j + 1));
      return j < parts.length && segmentMatches(segments[i], parts[j]) && go(i + 1, j + 1);
    };
    return go(0, 0);
  });
}

// Whether a file is in the `files` globs (absent: everywhere) and outside the `exempt` ones.
export const inScope = (file, { files, exempt }) =>
  (files === undefined || files.some((glob) => globMatches(glob, file))) && !(exempt ?? []).some((glob) => globMatches(glob, file));

// ---- merging settings of one rule ----------------------------------------------------------

export const bareName = (name) => name.replace(/^eslint\//, '');

// Other names that Oxlint 1.94.0 reads as a plugin, and the one name a spec writes for it (crates/oxc_linter/src/config/plugins.rs and
// rules.rs at the tag oxlint_v1.94.0; a test runs them). Two names for one rule would count as two rules, and Oxlint keeps the
// options of one. `@next/next` is the name of the Next.js plugin because the entries use it.
export const PLUGIN_ALIASES = {
  '@typescript-eslint': 'typescript', 'typescript-eslint': 'typescript', typescript_eslint: 'typescript',
  'react-hooks': 'react', react_hooks: 'react', react_perf: 'react-perf',
  'jsx-a11y-x': 'jsx-a11y', jsx_a11y: 'jsx-a11y', 'jsx_a11y-x': 'jsx-a11y',
  'import-x': 'import', deepscan: 'oxc', nextjs: '@next/next', '@next': '@next/next',
};
// The names under `typescript/` that Oxlint reads as the ESLint rule (utils/mod.rs at the same tag, less `no-invalid-this`, a rule
// that 1.94.0 does not have).
export const ESLINT_IN_TYPESCRIPT = [
  'class-methods-use-this', 'default-param-last', 'init-declarations', 'max-params', 'no-array-constructor', 'no-dupe-class-members',
  'no-empty-function', 'no-loop-func', 'no-loss-of-precision', 'no-magic-numbers', 'no-redeclare', 'no-restricted-imports',
  'no-shadow', 'no-unused-expressions', 'no-unused-vars', 'no-use-before-define', 'no-useless-constructor',
];

// The name a spec writes for a rule. As in Oxlint, a scoped name splits at its last slash and any other at its first, and
// `eslint-plugin-x`, `oxlint-plugin-x` and `@scope/eslint-plugin` stand for `x` and `@scope`.
export function specName(name) {
  const at = name.startsWith('@') ? name.lastIndexOf('/') : name.indexOf('/');
  if (at === -1) return name;
  const rule = name.slice(at + 1);
  const short = name.slice(0, at).replace(/^(?:([^/]*)\/)?(?:eslint|oxlint)-plugin(-|$)/, (whole, scope, dash) => {
    if (scope === undefined) return dash === '-' ? '' : whole;
    return dash === '-' ? `${scope}/` : scope;
  });
  const plugin = Object.hasOwn(PLUGIN_ALIASES, short) ? PLUGIN_ALIASES[short] : short;
  return plugin === 'typescript' && ESLINT_IN_TYPESCRIPT.includes(rule) ? rule : `${plugin}/${rule}`;
}

const severityOf = (setting) => (Array.isArray(setting) ? setting[0] : setting);
const unique = (items) => [...new Map(items.map((item) => [JSON.stringify(item), item])).values()];
const SET_DIFFERENTLY = (id, rule, other) => `${id}: rule ${rule} is set differently from ${other}, and a fragment holds one setting per rule`;

// Rules whose options are lists or maps that two entries may both add to. Anything else must be set alike.
const MERGERS = {
  'no-restricted-imports': (rule, list) => {
    const forms = list.map(({ setting }) => {
      const options = setting.slice(1);
      const object = options.length === 1 && !Array.isArray(options[0]) && typeof options[0] === 'object' && ('paths' in options[0] || 'patterns' in options[0]);
      return object ? { object, paths: options[0].paths ?? [], patterns: options[0].patterns ?? [] } : { object, paths: options, patterns: [] };
    });
    const paths = unique(forms.flatMap((f) => f.paths));
    const patterns = unique(forms.flatMap((f) => f.patterns));
    const objectForm = forms.some((f) => f.object) || patterns.length > 0;
    const value = objectForm ? { ...(paths.length > 0 ? { paths } : {}), ...(patterns.length > 0 ? { patterns } : {}) } : undefined;
    return { setting: [severityOf(list[0].setting), ...(objectForm ? [value] : paths)] };
  },
  'no-restricted-properties': (rule, list) => ({ setting: [severityOf(list[0].setting), ...unique(list.flatMap(({ setting }) => setting.slice(1)))] }),
  'no-restricted-globals': (rule, list) => ({ setting: [severityOf(list[0].setting), ...unique(list.flatMap(({ setting }) => setting.slice(1)))] }),
  'vitest/no-restricted-matchers': (rule, list) => {
    const map = {};
    const owner = {};
    for (const { id, setting } of list) {
      for (const [name, text] of Object.entries(setting[1] ?? {})) {
        if (name in map && map[name] !== text) return { problem: `${id}: rule ${rule} gives ${name} another text than ${owner[name]}` };
        map[name] = text;
        owner[name] ??= id;
      }
    }
    return { setting: [severityOf(list[0].setting), map] };
  },
};

export const takesMessage = (rule) => Object.hasOwn(MERGERS, bareName(rule));

// The merge of the settings of one rule that all apply to one file, `list` being `{ id, setting }` in entry order.
// Returns `{ setting }` or `{ problem }`. Severities must be equal. A rule in MERGERS combines the items of the
// entries; any other rule must be set the same way by all of them. Exact duplicates are written once.
export function mergeSettings(rule, list) {
  const name = bareName(rule);
  const [first, ...rest] = list;
  for (const other of rest) {
    if (severityOf(other.setting) !== severityOf(first.setting)) {
      return { problem: `${other.id}: rule ${rule} is ${severityOf(other.setting)} but ${first.id} sets it to ${severityOf(first.setting)}` };
    }
  }
  if (!Object.hasOwn(MERGERS, name)) {
    const other = rest.find((o) => JSON.stringify(o.setting) !== JSON.stringify(first.setting));
    return other ? { problem: SET_DIFFERENTLY(other.id, rule, first.id) } : { setting: first.setting };
  }
  if (list.length === 1) return { setting: first.setting };
  const shaped = list.find(({ setting }) => !Array.isArray(setting) || setting.length < 2);
  if (shaped) return { problem: `${shaped.id}: rule ${rule} is written without options, and ${list.find((o) => o !== shaped).id} adds items to it` };
  return MERGERS[name](rule, list);
}

// The setting with each message item carrying its rule ID. Items the spec gives without a message get `text`; a
// message that does not start with the ID gets the ID in front. A bare string item becomes `{ name, message }` (a
// pattern string `{ group: [..], message }`). Rules without messages, and settings without options, stay as they are.
export function withMessages(rule, setting, id, text) {
  const name = bareName(rule);
  if (!Object.hasOwn(MERGERS, name) || !Array.isArray(setting) || setting.length < 2) return setting;
  const tag = (message) => (typeof message === 'string' ? (message.startsWith(`${id}: `) ? message : `${id}: ${message}`) : text);
  const object = (item) => (typeof item === 'string' ? undefined : { ...item, message: tag(item.message) });
  const [severity, ...options] = setting;
  if (name === 'vitest/no-restricted-matchers') return [severity, Object.fromEntries(Object.entries(options[0] ?? {}).map(([key, value]) => [key, tag(value)]))];
  if (name === 'no-restricted-properties') return [severity, ...options.map(object)];
  if (name === 'no-restricted-globals') return [severity, ...options.map((item) => (typeof item === 'string' ? { name: item, message: text } : object(item)))];
  const path = (item) => (typeof item === 'string' ? { name: item, message: text } : object(item));
  const pattern = (item) => (typeof item === 'string' ? { group: [item], message: text } : object(item));
  const first = options[0];
  if (options.length === 1 && first && !Array.isArray(first) && typeof first === 'object' && ('paths' in first || 'patterns' in first)) {
    return [severity, { ...(first.paths ? { paths: first.paths.map(path) } : {}), ...(first.patterns ? { patterns: first.patterns.map(pattern) } : {}) }];
  }
  return [severity, ...options.map(path)];
}

// ---- the planner ---------------------------------------------------------------------------

export const REGION_CAP = 256;
const MAX_ATOMS = 12;
export const REGION_GLOB_CAP = 64;

// contributions: `{ id, setting, files?, exempt? }` in entry order, `files` and `exempt` being lists of globs.
// Returns `{ base, overrides, problems }`: `base` is the merged setting of the entries that apply to every file not
// matched by an `exempt` list (undefined when there is none), `overrides` is `{ files, setting, ids }` in order, with
// `setting` the string 'off' where no entry applies. Each `files` or `exempt` list is one atom: a file matches it when
// it matches one glob of the list. The overrides are the non-empty intersections of atoms (the region where a file
// matches exactly these lists or more), in order of the number of atoms, and one is left out when its setting equals
// the setting of each region one atom short of it, which the overrides before it already give.
export function planOverrides(rule, contributions, { cap = REGION_CAP } = {}) {
  const problems = [];
  const atoms = [];
  const atomOf = (list) => {
    const key = JSON.stringify(list);
    let index = atoms.findIndex((a) => a.key === key);
    if (index === -1) {
      const texts = list.flatMap((glob) => parseGlob(glob).map((segments) => segments.join('/')));
      index = atoms.push({ key, list, globs: union(texts) }) - 1;
    }
    return index;
  };
  const rows = contributions.map((c) => ({
    ...c,
    fileAtom: c.files === undefined ? undefined : atomOf(c.files),
    exemptAtom: c.exempt === undefined || c.exempt.length === 0 ? undefined : atomOf(c.exempt),
  }));
  const settingOf = (mask) => {
    const applies = rows.filter((r) => (r.fileAtom === undefined || (mask >> r.fileAtom) & 1) && (r.exemptAtom === undefined || !((mask >> r.exemptAtom) & 1)));
    if (applies.length === 0) return { setting: null, ids: [] };
    const merged = mergeSettings(rule, applies);
    if (merged.problem) {
      if (!problems.includes(merged.problem)) problems.push(merged.problem);
      return { setting: applies[0].setting, ids: applies.map((r) => r.id) };
    }
    return { setting: merged.setting, ids: applies.map((r) => r.id) };
  };
  const cache = new Map();
  const keyOf = (mask) => {
    if (!cache.has(mask)) cache.set(mask, JSON.stringify(settingOf(mask).setting));
    return cache.get(mask);
  };
  const base = settingOf(0);
  const n = atoms.length;
  if (n > MAX_ATOMS) return { base: base.setting ?? undefined, baseIds: base.ids, overrides: [], problems: [`${rule}: ${n} different files or exempt lists, more than the ${MAX_ATOMS} the planner handles`] };
  const regions = new Map([[0, ['**']]]);
  const empty = new Set();
  const emitted = [];
  let visited = 0;
  for (let size = 1; size <= n; size += 1) {
    for (let mask = 1; mask < 1 << n; mask += 1) {
      if (popcount(mask) !== size) continue;
      const parents = [...Array(n).keys()].filter((bit) => (mask >> bit) & 1).map((bit) => mask & ~(1 << bit));
      if (parents.some((p) => empty.has(p))) {
        empty.add(mask);
        continue;
      }
      const low = mask & -mask;
      const lowBit = 31 - Math.clz32(low);
      const rest = mask & ~low;
      const region = rest === 0 ? atoms[lowBit].globs : intersectNormal(regions.get(rest), atoms[lowBit].globs);
      if (region.length === 0) {
        empty.add(mask);
        continue;
      }
      if (region.length > REGION_GLOB_CAP) {
        return { base: base.setting ?? undefined, baseIds: base.ids, overrides: [], problems: [`${rule}: the files and exempt lists of its entries overlap in a region that needs more than ${REGION_GLOB_CAP} globs`] };
      }
      visited += 1;
      if (visited > cap) {
        return { base: base.setting ?? undefined, baseIds: base.ids, overrides: [], problems: [`${rule}: the files and exempt lists of its entries split the files into more than ${cap} regions`] };
      }
      regions.set(mask, region);
      if (parents.every((p) => keyOf(p) === keyOf(mask))) continue;
      const { setting, ids } = settingOf(mask);
      emitted.push({ files: size === 1 ? atoms[lowBit].list : region.map((text) => textOf(text.split('/'))), setting: setting ?? 'off', ids, globs: region });
    }
  }
  // An override with the same files as a later one never wins. Neighbours with one setting are one override.
  const later = (o, i) => emitted.slice(i + 1).some((p) => JSON.stringify(p.globs) === JSON.stringify(o.globs));
  const overrides = [];
  for (const o of emitted.filter((o, i) => !later(o, i))) {
    const last = overrides.at(-1);
    if (last && JSON.stringify(last.setting) === JSON.stringify(o.setting)) {
      last.files = union(last.files, o.files);
      last.ids = union(last.ids, o.ids);
    } else overrides.push({ files: o.files, setting: o.setting, ids: o.ids });
  }
  return { base: base.setting ?? undefined, baseIds: base.ids, overrides, problems };
}

const popcount = (mask) => { let n = 0; for (let m = mask; m; m &= m - 1) n += 1; return n; };

// Every glob of the lists, as problem lines naming the entry. Used by the spec checks.
export function globProblems(id, field, globs) {
  return globs.flatMap((glob) => {
    try {
      parseGlob(glob);
      return [];
    } catch (error) {
      if (error instanceof GlobError) return [`${id}: ${field} ${error.message}`];
      throw error;
    }
  });
}
