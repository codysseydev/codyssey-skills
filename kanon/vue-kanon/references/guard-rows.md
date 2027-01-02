# Vue: guard rows

The Vitest rows for the rules of this pack that Oxlint cannot check, as text to copy into a project. Oxlint reads only the `<script>` blocks of a `.vue` file, so nothing in a template reaches it. A row is a pattern, an allowlist, a rule id and a fix over one shared helper.

## Where the test goes

A project has one guard test: `test/architectureRules.test.ts`, next to `src/` (in a Nuxt app, next to `app/`). Copy the `ts` blocks of this file into it in order, the helper first. In a Nuxt app, append the block of `guard-rows.md` in `nuxt-kanon` after them. The typecheck needs `@types/node`, and `node` in the `types` of the `tsconfig`. In a project from `create-vue`, add `test/**/*.ts` to the `include` of `tsconfig.vitest.json`, because no config names that folder (VTOOL-004). A Nuxt app needs another setting: see "Where the row goes" in the file of `nuxt-kanon`.

Then run `vitest run test/architectureRules.test.ts`. If it reports no test files, the `include` of the Vitest config leaves the file out: add the path there.

In a workspace, each package with `.vue` files has its own guard test. The rows do not read a sibling package.

## Allowlists

Every allowlist starts empty. TSTEST-004 in `typescript-kanon` sets how it changes: an exception is an entry with a reason beside the row, and the pattern stays as it is. An entry is `{ key: 'src/components/LegacyHelp.vue', reason: 'why this file may do it' }`. The key is the file path, or the key that the failure prints after the line. It matches exactly and is never a glob. One entry covers every violation of the row in that file.

A row also fails when:

- an entry suppressed no violation, for example because the file was fixed or deleted;
- an entry has a blank reason;
- another row has the same id;
- its `files` globs match no file.

`except` lists the files where the rule allows the thing. It is part of the rule, not a place for exceptions.

## Rule ids

A row carries the id of the rule it checks. A rule that is not written yet has a placeholder of the form `<PREFIX>-xxx-<name>`: the issue that writes the rule replaces the whole string with the rule's id, here and in the rule's `Check:` line. Until then the placeholders differ per row, because two rows with one id fail. The two rows of `vue-ui` (`VUI-020`, `VUI-023`) already carry the id of their written rule.

## The helper

Same helper as `node-kanon`, copied from its `guard-rows.md`, because a Vue project does not install that skill. Change both copies together.

The rows of this pack do not use `SOURCE`, `importOf` and `moduleOf`. Delete the three from the project's copy, and `posix` from the import, unless a row of your own uses them: `noUnusedLocals` is on in the Vue `tsconfig` and fails the typecheck otherwise.

```ts
import { globSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { expect, it } from 'vitest';

type GuardRow = {
  id: string;
  files: string[];
  /** Globs where the rule itself allows the match. */
  except?: string[];
  pattern: RegExp;
  /** Returns the allowlist key of a violation, or null when the match is fine. Default: the file path. */
  judge?: (match: RegExpExecArray, file: string) => string | null;
  allowlist: { key: string; reason: string }[];
  fix: string;
};

const ROOT = join(import.meta.dirname, '..');
const SOURCE = ['src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'];

// Strings, templates and comments. The lookbehinds keep `://` and an escaped `/` in a regex literal
// from opening a comment.
const TOKEN =
  /(['"])(?:\\.|(?!\1)[^\\\n])*\1|`(?:\\[\s\S]|[^\\`])*`|(?<!\\)\/\*[\s\S]*?\*\/|(?<![:\\])\/\/.*/g;

/** Blanks the comments of a code file and lists its quoted strings. Any other file is plain text. */
function readSource(file: string): { text: string; quoted: [number, number][] } {
  const raw = readFileSync(join(ROOT, file), 'utf8');
  const quoted: [number, number][] = [];
  if (!/\.[cm]?[jt]sx?$/.test(file)) return { text: raw, quoted };
  const text = raw.replace(TOKEN, (token, quote: string | undefined, start: number) => {
    if (quote !== undefined) quoted.push([start, start + token.length]);
    return token.startsWith('/') ? token.replace(/[^\n]/g, ' ') : token;
  });
  return { text, quoted };
}

/** Matches a specifier after `from`, `import`, `import(` or `require(`. `specifier` is regex source. */
const importOf = (specifier: string): RegExp =>
  new RegExp(
    String.raw`\b(?:from|import|(?:import|require|getBuiltinModule)\s*\()\s*(['"\x60])(?<specifier>${specifier})\1`,
  );

/** The module a specifier points into, and the path inside that module. */
function moduleOf(specifier: string, file: string): { module: string; inside: string } | null {
  const path = specifier.startsWith('.') ? `${posix.dirname(file)}/${specifier}` : specifier;
  const [, module, inside = ''] =
    /(?:^|[/#@~])modules\/([^/]+(?=\/)|[^/.]+$)\/?(.*)$/.exec(posix.normalize(path)) ?? [];
  return module === undefined ? null : { module, inside };
}

/** The regular files that match. A glob such as `Dockerfile*` also matches a folder, and a folder cannot be read. */
const listFiles = (patterns: string[], exclude: string[] = []): string[] =>
  globSync(patterns, { cwd: ROOT, exclude })
    .filter((path) => statSync(join(ROOT, path), { throwIfNoEntry: false })?.isFile() === true)
    .sort();

const rowIds: string[] = [];

function guardRow({ id, files, except = [], pattern, judge, allowlist, fix }: GuardRow): void {
  rowIds.push(id);
  it(`${id} finds no violation`, () => {
    const problems: string[] = [];
    const suppressed = new Set<string>();
    const everyMatch = new RegExp(pattern, `${pattern.flags.replace('g', '')}g`);
    if (rowIds.filter((other) => other === id).length > 1) {
      problems.push(`${id} is the id of more than one row. Give each row its own id.`);
    }
    if (listFiles(files).length === 0) {
      problems.push(`${id} scans no file: ${files.join(', ')} matches nothing in ${ROOT}`);
    }
    for (const path of listFiles(files, except)) {
      const file = path.replaceAll('\\', '/');
      const { text, quoted } = readSource(file);
      for (const match of text.matchAll(everyMatch)) {
        if (quoted.some(([start, end]) => match.index > start && match.index < end)) continue;
        const key = judge ? judge(match, file) : file;
        if (key === null) continue;
        if (allowlist.some((entry) => entry.key === key)) {
          suppressed.add(key);
          continue;
        }
        const line = text.slice(0, match.index).split('\n').length;
        const violation = `${id} ${file}:${line} ${match[0].replace(/\s+/g, ' ')}`.trim();
        const entry = key === file ? '' : ` (key: ${key})`;
        problems.push(`${violation}${entry}\n  Fix: ${fix}`);
      }
    }
    for (const { key, reason } of allowlist) {
      if (reason.trim() === '') problems.push(`${id} allowlist entry "${key}" has no reason.`);
      if (!suppressed.has(key)) {
        problems.push(
          `${id} allowlist entry "${key}" (${reason}) matches no violation: delete the entry.`,
        );
      }
    }
    expect(problems.join('\n')).toBe('');
  });
}
```

The rows read text, not a syntax tree. A `.vue` file is plain text to the helper, so the pattern of the template rows does the reading (next section). A folder or file whose name starts with a dot is not scanned, and a folder that is a symbolic link is not followed.

## HTML is written only by a sanitizer

`v-html` writes a string into the page as HTML. Its value is one call of a function named in `SANITIZERS`, such as `v-html="sanitizeHtml(post.body)"`, and nothing else. The list starts empty, so every `v-html` fails until the project names its sanitizer there. A name in the list is not an allowlist entry: it is part of the rule. The rule is `VSEC-001`.

The block starts with what the template rows share. `START_TAG` matches one start tag at a time and reads quoted values whole, so a `>` inside `v-for="x in a > b"` does not end the tag. It also consumes comments, `<script>` and `<style>` blocks and `{{ }}`, which hold no tags. The text of such a match has no attributes, so the rows let it pass.

```ts
const VUE_FILES = ['*.vue', '!(node_modules)/**/*.vue'];
const INSTALLED = ['**/node_modules/**'];

const TAG_BODY = /(?:"[^"]*"|'[^']*'|[^'">])*/.source;
const START_TAG = new RegExp(
  [
    String.raw`<!--[\s\S]*?-->`,
    String.raw`<(script|style)(?=[\s/>])${TAG_BODY}(?<!/)>[\s\S]*?</\1\s*>`,
    String.raw`\{\{[\s\S]*?\}\}`,
    String.raw`<[a-zA-Z][^\s/>"']*(?<attributes>${TAG_BODY})>`,
  ].join('|'),
);

/** The attributes of a start tag by name. One without a value maps to an empty string. */
function attributesOf(tag: RegExpExecArray): Map<string, string> {
  const attribute = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g;
  const attributes = new Map<string, string>();
  for (const match of (tag.groups?.attributes ?? '').matchAll(attribute)) {
    attributes.set(match[1] ?? '', match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attributes;
}

const SANITIZERS: string[] = [];

/** Whether the expression is one call of a listed sanitizer and nothing else. */
function isSanitized(expression: string): boolean {
  const call = /^\s*([\w$.]+)\s*\(/.exec(expression);
  if (call === null || !SANITIZERS.includes(call[1] ?? '')) return false;
  // Quoted text goes first, so a parenthesis inside a string does not count.
  const rest = expression
    .slice(call[0].length)
    .replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '')
    .trim();
  let depth = 1;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest.charAt(i) === '(') depth += 1;
    if (rest.charAt(i) === ')') depth -= 1;
    if (depth === 0) return i === rest.length - 1;
  }
  return false;
}

guardRow({
  id: 'VSEC-001',
  files: VUE_FILES,
  except: INSTALLED,
  pattern: START_TAG,
  judge: (match, file) => {
    const value = attributesOf(match).get('v-html');
    return value === undefined || isSanitized(value) ? null : file;
  },
  allowlist: [],
  fix: 'Pass the value through a sanitizer named in SANITIZERS, as in v-html="sanitizeHtml(post.body)", or render it as text with {{ }}.',
});
```

Misses: HTML written without the directive. The row `VSEC-002` below reports the bindings, such as `:innerHTML="html"`, and the Oxlint check of the rule `VSEC-002` reports `element.innerHTML = html` in a script. Neither reports `h('div', { innerHTML: html })`. Whether a function in `SANITIZERS` cleans anything. It also reports a sanitized value that is not a direct call: a `computed` that holds `sanitizeHtml(post.body)`, `sanitizeHtml(a) + sanitizeHtml(b)`, and a call followed by `!` or `as string`. Make it one call.

These limits hold for every row that reads tags (`v-html`, an `innerHTML` binding, a loop key, a condition on a loop, `VUI-023`, `VUI-020`):

- A template that is not in the `.vue` file as HTML is not read: `<template lang="pug">`, `<template src="./page.html">`, a `template` string in a component object, a render function, JSX.
- Text with a `<` followed directly by a letter outside `{{ }}` is read as a tag. The compiler reads it as a tag too.
- A custom block that shows template code, such as `<docs>`, is read as template.

## No binding writes HTML

`v-html` is the only way a template writes HTML, so there is one thing to check. A binding to the DOM property `innerHTML` or `outerHTML` does the same work without the directive, and the row reports these spellings: `:innerHTML`, `v-bind:innerHTML`, `.innerHTML`, the same with a modifier (`:innerHTML.prop`), and the key in an object, `v-bind="{ innerHTML: html }"` or `:="{ innerHTML }"`. A sanitized value is reported too: write it as `v-html="sanitizeHtml(post.body)"`. The rule is `VSEC-002`.

```ts
const HTML_BINDING = /^(?:\.|:|v-bind:)(?:inner|outer)HTML(?:\.[\w-]+)*$/;
/** The key `innerHTML` or `outerHTML` in an object literal, also quoted or in the short form. */
const HTML_KEY = /[{,]\s*(['"]?)(?:inner|outer)HTML\1\s*[:,}]/;

guardRow({
  id: 'VSEC-002',
  files: VUE_FILES,
  except: INSTALLED,
  pattern: START_TAG,
  judge: (match, file) => {
    const writesHtml = [...attributesOf(match)].some(([name, value]) =>
      name === 'v-bind' || name === ':' ? HTML_KEY.test(value) : HTML_BINDING.test(name),
    );
    return writesHtml ? file : null;
  },
  allowlist: [],
  fix: 'Write the HTML with v-html="sanitizeHtml(post.body)", or render the value as text with {{ }}.',
});
```

Misses: an object that is built in the script, `v-bind="attrs"`. A name that is only known at run time, `:[name]="html"`, a computed key, `v-bind="{ ['innerHTML']: html }"`, and a kebab-case spelling with `.camel`. A handler that writes the property, `@click="element.innerHTML = html"`: Oxlint does not read it either, because it is in the template. A constant in the template, `innerHTML="<b>new</b>"`, which holds no content. `srcdoc`, which has its own rule (`VSEC-003`). It also reports `:innerHTML.attr`, which only sets an attribute with that name. The row shares the limits of the tag reader above.

## A loop has a key

Every element with `v-for` has a `:key`. `v-bind:key` and the short form `:key` without a value (Vue 3.4 and later) count. On `<template v-for>` the key sits on the `<template>` tag itself. A `<template v-for>` that fills a slot, such as `<template v-for="(_, name) in $slots" #[name]="props">`, needs no key: Vue compiles it to the same code with and without one. The rule is `VSFC-029`.

```ts
guardRow({
  id: 'VSFC-029',
  files: VUE_FILES,
  except: INSTALLED,
  pattern: START_TAG,
  judge: (match, file) => {
    const attributes = attributesOf(match);
    const isSlot = [...attributes.keys()].some((name) => /^(?:#|v-slot(?::|$))/.test(name));
    if (isSlot && /^<template(?=[\s/>])/.test(match[0])) return null;
    const keyed = attributes.has(':key') || attributes.has('v-bind:key');
    return attributes.has('v-for') && !keyed ? file : null;
  },
  allowlist: [],
  fix: 'Add a :key with a stable id of the item, such as :key="user.id". On <template v-for> the key goes on the <template> tag.',
});
```

Misses: whether the key is stable and unique, so `:key="index"` passes. It also reports a key inside `v-bind="{ key: user.id }"`, and a plain `key="user"`, which gives every item the same key.

## A loop has no condition on the same element

An element with `v-for` has no `v-if` and no `v-else-if`. Vue evaluates the condition first, so it cannot read the loop variable: `<li v-for="user in users" v-if="user.isActive">` renders nothing and throws "Cannot read properties of undefined". `v-else` takes no expression, so it is not reported. Filter in a `computed` list, or put the `v-if` on an element inside `<template v-for>`. The rule is `VSFC-030`.

```ts
guardRow({
  id: 'VSFC-030',
  files: VUE_FILES,
  except: INSTALLED,
  pattern: START_TAG,
  judge: (match, file) => {
    const attributes = attributesOf(match);
    const conditional = attributes.has('v-if') || attributes.has('v-else-if');
    return attributes.has('v-for') && conditional ? file : null;
  },
  allowlist: [],
  fix: 'Loop over a computed list that is already filtered, or move the v-if to an element inside <template v-for>.',
});
```

Misses: a `v-if` on a component whose root element has the `v-for`, because those are two elements. A false alarm: text that looks like a tag inside a `v-pre` block, which Vue does not compile, is read as a tag. The row shares the limits of the tag reader above.

## A component name has two words

The file name of a component has at least two words, split at a hyphen, an underscore or a capital letter: `UserCard.vue` or `user-card.vue`, not `Card.vue`. HTML elements have one word, so a two-word name cannot clash with one. The row judges the `.vue` files in a folder named `components` under `src/`. The root `src/App.vue` is not in such a folder, so the row does not judge it. The rule is `VSFC-005`. `VSFC-004` sets the casing of the file name (`UserCard.vue`) and has no row, so this row accepts both forms.

The row reads every `.vue` file and judges the path, because a glob for `components/` would fail with "scans no file" in a project that has no such folder yet.

```ts
guardRow({
  id: 'VSFC-005',
  files: VUE_FILES,
  except: INSTALLED,
  pattern: /^/,
  judge: (_match, file) => {
    const name = /^src\/(?:.*\/)?components\/(?:.*\/)?([^/]+)\.vue$/.exec(file)?.[1];
    if (name === undefined) return null;
    const words = name.split(/[-_]|(?<=[a-z\d])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).filter(Boolean);
    return words.length > 1 ? null : file;
  },
  allowlist: [],
  fix: 'Rename the file to two or more words, such as UserCard.vue instead of Card.vue.',
});
```

Misses: a component in a folder with another name, such as `src/widgets/Card.vue`. A name set with `defineOptions({ name: 'Card' })`, and a name given in `app.component('Card', ...)`. It also reports `components/user-card/index.vue`, because Vue takes the component name from the file name.

Nuxt builds a component name from the folders and the file, so `app/components/base/Button.vue` is `BaseButton`, and the file name alone does not decide. In a Nuxt app with the default `srcDir` the row passes on every file, because the components are in `app/`. With `srcDir: 'src/'` it judges `src/components/` and reports `src/components/base/Button.vue`, although the name has two words. Leave the row out of such an app. `NUXT-008` asks for the full name in the file name, and there is no guard row for it yet.

A UI kit that copies components into `components/ui/` (shadcn-vue is one) brings one-word files such as `components/ui/button/Button.vue`. Put each in the allowlist with the reason "UI kit file". An `except` glob for `components/ui/**` would be shorter, but it would also hide a one-word component that someone adds there later, so the row would miss a real fault.

## The typecheck of `.vue` files is pinned

`vue-tsc` does not run on TypeScript 7, so a package that lists it stays on TypeScript 6 while the other packages use `tsc` 7. A package that lists `vue-tsc` in `dependencies` or `devDependencies` names one exact version of `vue-tsc` and one exact 6.x version of `typescript` in the same file. A range (`^6.0.3`, `~6.0.3`, `6.x`), a missing `typescript` and a `catalog:` value are violations: none of them shows the pinned version. A package without `vue-tsc` is not judged. A `package.json` that is not valid JSON is reported with the allowlist key `<path> is not valid JSON`. The rule is `VTOOL-003`.

The row reads every `package.json` below the folder of the guard test, because the typecheck package is separate from the app.

```ts
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

guardRow({
  id: 'VTOOL-003',
  files: ['package.json', '!(node_modules)/**/package.json'],
  except: INSTALLED,
  pattern: /^/,
  judge: (match, file) => {
    let manifest: {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    try {
      manifest = JSON.parse(match.input);
    } catch {
      return `${file} is not valid JSON`;
    }
    const versions = new Map(
      Object.entries({ ...manifest.dependencies, ...manifest.devDependencies }),
    );
    const checker = versions.get('vue-tsc');
    if (checker === undefined) return null;
    const typescript = versions.get('typescript') ?? '';
    const pinned = EXACT_VERSION.test(checker) && EXACT_VERSION.test(typescript);
    return pinned && typescript.startsWith('6.') ? null : file;
  },
  allowlist: [],
  fix: 'In the package that runs vue-tsc, pin "typescript" to one exact 6.x version, such as "6.0.3", and "vue-tsc" to one exact 3.4.x version, such as "3.4.5".',
});
```

Misses: a project with `.vue` files and no `vue-tsc` at all. `vue-tsc` in `optionalDependencies` or `peerDependencies`. A `vue-tsc` version outside 3.4.x, and an exact version that was never published. A TypeScript version forced by `overrides` in `pnpm-workspace.yaml`. A `package.json` in a folder above the guard test, such as the workspace root.

## pnpm is pinned to one version

`packageManager` in `package.json` is `pnpm@` and one full version, as VTOOL-011 asks. The row is the row `NTOOL-009` of `node-kanon` with the id of this pack. Change both copies together. A prerelease and a `+sha512.` hash after the version are allowed. In a pnpm workspace the field sits in the root `package.json`, so a package with its own guard test adds the entry `{ key: 'package.json', reason: 'the workspace root names the version' }`.

```ts
guardRow({
  id: 'VTOOL-011',
  files: ['package.json'],
  pattern:
    /^(?![\s\S]*"packageManager"\s*:\s*"pnpm@\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+sha\d+\.[\da-f]+)?")|"packageManager"\s*:\s*[{[]/,
  allowlist: [],
  fix: 'Set "packageManager" to one exact version, for example "pnpm@12.31.0", and remove devEngines.packageManager.',
});
```

Misses: a version that was never published, since the row checks only the form. A string `packageManager` key nested in another object of the file. `pmOnFail` in `pnpm-workspace.yaml`, which with `ignore` or `warn` runs whatever version is installed. A second pnpm version, or a use of Corepack, in a CI workflow or a Dockerfile. It also reports any object or array named `packageManager` elsewhere in the file.

## An image has an alt text, and a click handler sits on a button or a link

Two rows for the rules `VUI-023` and `VUI-020` of `vue-ui`. Oxlint cannot check either: it reads no template. Both patterns sit in one start tag, so the tag reader of the rows above is enough. The `ts` block below uses `VUE_FILES`, `INSTALLED`, `START_TAG` and `attributesOf` from the block of the `v-html` row.

`VUI-023`: every `<img>` has an `alt`. An empty `alt=""` counts, because it marks a decorative image. `:alt` and `v-bind:alt` count, with modifiers such as `:alt.attr`. In a Nuxt app with `@nuxt/image` the row also reads `<NuxtImg>`, which takes `alt` like a native `<img>` (https://nuxt.com/modules/image/usage/nuxt-img, read 2026-12-27). `<NuxtPicture>` is not read: its page does not say how it handles `alt`. A tag with an object spread, `v-bind="imageProps"` or `:="imageProps"`, is not reported, because the spread may hold the `alt`.

`VUI-020`: a `<div>` or `<span>` has no click listener. `@click`, `v-on:click` and their modifiers (`@click.stop`) count when they name a handler. A bare `@click.stop` or `@click.prevent` with no value only stops the event and is not a listener. A listener on a `<button>`, an `<a>` or a `<RouterLink>` is fine.

```ts
const IMAGE_TAG = /^<(?:img|NuxtImg|nuxt-img)(?=[\s/>])/;
const STATIC_TAG = /^<(?:div|span)(?=[\s/>])/;
const HAS_ALT = /^(?:alt|(?::|v-bind:)alt(?:\.[\w-]+)*|v-bind|:)$/;
const CLICK_LISTENER = /^(?:@|v-on:)click(?:\.[^\s=]+)*$/;

guardRow({
  id: 'VUI-023',
  files: VUE_FILES,
  except: INSTALLED,
  pattern: START_TAG,
  judge: (match, file) => {
    if (!IMAGE_TAG.test(match[0])) return null;
    const names = [...attributesOf(match).keys()];
    return names.some((name) => HAS_ALT.test(name)) ? null : file;
  },
  allowlist: [],
  fix: 'Add an alt that says what the image shows, or alt="" when it only decorates the page.',
});

guardRow({
  id: 'VUI-020',
  files: VUE_FILES,
  except: INSTALLED,
  pattern: START_TAG,
  judge: (match, file) => {
    if (!STATIC_TAG.test(match[0])) return null;
    return [...attributesOf(match)].some(
      ([name, value]) => CLICK_LISTENER.test(name) && value.trim() !== '',
    )
      ? file
      : null;
  },
  allowlist: [],
  fix: 'Use a <button type="button"> for an action and an <a> or <RouterLink> for a navigation, instead of a click listener on a <div> or <span>.',
});
```

Misses for `VUI-023`: whether the text of the `alt` says anything useful, so `alt="image"` passes. An `<input type="image">`, which needs an `alt` too. An image written with `h('img', ...)` or in a render function. A `<picture>` with `<source>` elements and no `<img>`. An uppercase `<IMG>`. An `<img aria-hidden="true">` without `alt` is reported on purpose: HTML still asks for the attribute, so write `alt=""`. It reports an `<img>` whose `alt` comes from the caller through attribute fallthrough: declare an `alt` prop in the component and bind it with `:alt`.

Misses for `VUI-020`: a listener written as `v-on="{ click: open }"` or with a dynamic event name, `@[event]`. A listener on another element that is not interactive, such as `<li>`, `<p>` or `<td>`. A `<div role="button" tabindex="0" @click>`: it is reported on purpose, because the rule asks for a `<button>`. A listener that only closes a layer on a click on its backdrop (`@click.self`) is reported too: put it in the allowlist with the reason, and keep the Escape key working. A click listener on a `<div>` that holds `v-html` content, to catch clicks on links inside it, is reported as well: allowlist it with the reason.

## Row index

| Row | Files scanned | Rule area | Id or placeholder |
|---|---|---|---|
| `v-html` | `.vue` files | security | `VSEC-001` |
| `innerHTML` or `outerHTML` binding | `.vue` files | security | `VSEC-002` |
| `v-for` without a key | `.vue` files | components | `VSFC-029` |
| `v-if` with `v-for` on one element | `.vue` files | components | `VSFC-030` |
| one-word component name | `.vue` files in `components/` under `src/` | components | `VSFC-005` |
| typecheck pin | every `package.json` | tooling | `VTOOL-003` |
| pnpm pin | `package.json` next to the guard test | tooling | `VTOOL-011` |
| image without `alt` | `.vue` files | ui | `VUI-023` |
| click listener on a `div` or `span` | `.vue` files | ui | `VUI-020` |

A rule that has a row here names it in its `Check:` line.
