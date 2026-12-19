// UI evidence for the factory: detect UI changes, capture screenshots, compose before/after
// images and write the markdown fragment the run merges into the issue comment or the PR body.
//
// Usage:
//   node capture-ui.mjs detect   --files <path|-> | --base <ref> [--glob <pattern> ...] [--project <dir>] [--config <path>]
//   node capture-ui.mjs capture  --repo <owner/name> --issue <n> [--attempt <n>] --phase before|after|mockup
//                                --route <path> [--route ...] --project <dir> [--base-url <url>]
//                                [--phone] [--sign-in] [--mask <css> ...] [--ignore-request <substring> ...]
//                                [--caption <text> ...] [--config <path>]
//                                [--sha-from <dir>] [--playwright-from <dir>]
//   node capture-ui.mjs compose  --repo <owner/name> --issue <n> [--attempt <n>] --project <dir>
//                                [--playwright-from <dir>]
//   node capture-ui.mjs markdown --repo <owner/name> --issue <n> [--attempt <n>] --for plan|pr
//
// Project specifics (base URL, sign-in form, consent button, masks, globs) live in the optional
// `.factory/ui-capture.json`, read with `git -C <project> show origin/main:.factory/ui-capture.json`;
// `--config <path>` reads a file instead. See CONFIG_KEYS below. Without the file there is no
// sign-in, no masks, no consent click, and detect uses the Next.js default globs.
//
// `sign_in` is one object, or a list of objects that each add a `prefix`. A route signs in with the
// entry whose prefix is the longest path-boundary match ("/" matches every route) and with no entry
// when none matches. Each list entry keeps its own auth state file. A failed entry fails only its routes.
//
// Pages served from another repo's branch: `--project` still supplies the config, masks, credentials
// and (unless `--playwright-from` says otherwise) Playwright. `--sha-from <dir>` takes sha, branch and
// base_sha from that repo instead and adds `project_sha`, the `--project` repo's HEAD, to each shot.
// `--playwright-from <dir>` loads Playwright from that folder, on capture and compose.
//
// Evidence lives in $FACTORY_HOME/evidence/<owner>-<name>-<issue>-a<attempt>/ (FACTORY_HOME defaults
// to ~/.factory): before/, after/, mockup/, compare/, auth/state.json and manifest.json.
// Playwright is loaded from the project's own node_modules (or --playwright-from), never from this script's folder.
// detect, capture and compose print one JSON object, markdown prints text. Capture and compose
// record every failure as `not-exercised` and still exit 0. Exit 1 when markdown refuses or on an
// unexpected error (for example a corrupt manifest), 2 on bad usage.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_UI_GLOBS = [
  'app/**/page.tsx',
  'app/**/layout.tsx',
  'app/**/*.css',
  'src/features/**/*.tsx',
  'src/**/*.css',
  'public/**',
];
export const UI_EXCLUDES = ['**/*.test.*', '**/*.stories.*'];

export const ANIMATION_CSS = '*,*::before,*::after{animation:none!important;transition:none!important}';
export const MAX_SCREENS = 3;
export const TRUNCATED_CAPTION_SUFFIX = ' (first 3 screens)';
export const DESKTOP = { name: 'desktop', width: 1728, height: 997 };
export const PHONE = { name: 'phone', width: 393, height: 852 };
export const MOCKUP_CAPTION = 'Mockup, not implemented';
export const FILE_RE = /^(before|after|mockup|compare)\/[a-z0-9-]+\.png$/;
const NAV_TIMEOUT_MS = 180_000;
const IDLE_TIMEOUT_MS = 3_000;
const SUBMIT_ENABLED_TIMEOUT_MS = 15_000;
const IMAGES_TIMEOUT_MS = 30_000;
export const LOCK_STALE_MS = 30_000;
export const LOCK_WAIT_MS = 45_000;
const POST_SUBMIT_TIMEOUT_MS = 30_000;
const CONSENT_TIMEOUT_MS = 2_000;

export const USAGE = `usage:
  capture-ui.mjs detect   --files <path|-> | --base <ref> [--glob <pattern> ...] [--project <dir>] [--config <path>]
  capture-ui.mjs capture  --repo <owner/name> --issue <n> [--attempt <n>] --phase before|after|mockup --route <path> [--route ...] --project <dir> [--base-url <url>] [--phone] [--sign-in] [--mask <css> ...] [--ignore-request <substring> ...] [--caption <text> ...] [--config <path>] [--sha-from <dir>] [--playwright-from <dir>]
  capture-ui.mjs compose  --repo <owner/name> --issue <n> [--attempt <n>] --project <dir> [--playwright-from <dir>]
  capture-ui.mjs markdown --repo <owner/name> --issue <n> [--attempt <n>] --for plan|pr
detect: --files reads a list of changed paths; --base <ref> builds it with git -c core.quotepath=false diff --name-only <ref>...HEAD run in --project (default: the current directory)
config: .factory/ui-capture.json (read from origin/main) or --config <path>; keys: base_url, sign_in (an object, or a list of objects that each add a prefix), consent_button, hide_css, masks, globs, ignore_requests, phone
example base url: http://codyssey.test:3000`;

export class UsageError extends Error {}
export class RefusalError extends Error {}
export class ConfigError extends UsageError {}
export class ConfigUnreadableError extends Error {}
export class ManifestLockedError extends Error {}

// ---------- config ----------

const SIGN_IN_KEYS = ['path', 'email_selector', 'password_selector', 'submit_selector', 'signed_in', 'env_email', 'env_password'];
const SIGN_IN_OPTIONAL_KEYS = ['signed_in_phone', 'open'];
const SIGN_IN_PREFIX_KEY = 'prefix';
export const CONFIG_KEYS = ['base_url', 'sign_in', 'consent_button', 'hide_css', 'masks', 'globs', 'ignore_requests', 'phone'];

const isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x);
const ENV_NAME_RE = /^FACTORY_TEST_[A-Z0-9_]+$/;
export const isSafePath = (v) => typeof v === 'string' && v.startsWith('/') && !/^\/[\\/]/.test(v) && !/[\u0000-\u001f\u007f]/.test(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function parseBaseUrl(value, what = '--base-url') {
  let u;
  try {
    u = new URL(value);
  } catch {
    throw new UsageError(what === '--base-url' ? `bad ${what}: ${value}` : `bad ${what}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new UsageError(what === '--base-url' ? `${what} must be http or https: ${value}` : `${what} must be http or https`);
  return value;
}

function parseSignInEntry(s, label, bad, prefixed) {
  if (!isObject(s)) bad(`${label} must be an object`);
  const allowed = [...SIGN_IN_KEYS, ...SIGN_IN_OPTIONAL_KEYS, ...(prefixed ? [SIGN_IN_PREFIX_KEY] : [])];
  for (const k of Object.keys(s)) if (!allowed.includes(k)) bad(`unknown key ${label}.${k}`);
  for (const k of prefixed ? [SIGN_IN_PREFIX_KEY, ...SIGN_IN_KEYS] : SIGN_IN_KEYS) {
    if (s[k] === undefined) bad(`${label}.${k} is required`);
    if (k === 'signed_in') continue;
    if (typeof s[k] !== 'string' || !s[k]) bad(`${label}.${k} must be a non-empty string`);
  }
  if (!isSafePath(s.path)) bad(`${label}.path must start with a single / and hold no control characters`);
  if (s.path === '/' || /[?#]/.test(s.path)) bad(`${label}.path must not be / and must not hold ? or #`);
  if (prefixed) {
    if (!isSafePath(s.prefix)) bad(`${label}.prefix must start with a single / and hold no control characters`);
    if (/[?#]/.test(s.prefix) || (s.prefix !== '/' && s.prefix.endsWith('/'))) bad(`${label}.prefix must not hold ? or # and must not end with /`);
  }
  for (const k of ['env_email', 'env_password']) {
    if (!ENV_NAME_RE.test(s[k])) bad(`${label}.${k} must match ${ENV_NAME_RE}`);
  }
  const validProof = (si) => (typeof si === 'string' && si.length > 0)
    || (isObject(si) && Object.keys(si).sort().join() === 'name,role' && typeof si.role === 'string' && typeof si.name === 'string' && si.role && si.name);
  if (!validProof(s.signed_in)) bad(`${label}.signed_in must be a selector string or {role, name}`);
  if (s.signed_in_phone !== undefined && !validProof(s.signed_in_phone)) bad(`${label}.signed_in_phone must be a selector string or {role, name}`);
  if (s.open !== undefined && (typeof s.open !== 'string' || !s.open)) bad(`${label}.open must be a non-empty button name`);
}

export function parseConfig(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new ConfigError('ui-capture.json: not valid JSON');
  }
  const bad = (msg) => {
    throw new ConfigError(`ui-capture.json: ${msg}`);
  };
  if (!isObject(raw)) bad('must be a JSON object');
  for (const k of Object.keys(raw)) if (!CONFIG_KEYS.includes(k)) bad(`unknown key ${k}`);
  const cfg = {};
  if (raw.base_url !== undefined) {
    if (typeof raw.base_url !== 'string') bad('base_url must be a string');
    try {
      cfg.base_url = parseBaseUrl(raw.base_url, 'base_url');
    } catch (e) {
      bad(e.message);
    }
  }
  if (raw.consent_button !== undefined) {
    if (typeof raw.consent_button !== 'string' || !raw.consent_button) bad('consent_button must be a non-empty string');
    cfg.consent_button = raw.consent_button;
  }
  if (raw.phone !== undefined) {
    if (typeof raw.phone !== 'boolean') bad('phone must be a boolean');
    cfg.phone = raw.phone;
  }
  for (const k of ['hide_css', 'masks', 'globs', 'ignore_requests']) {
    if (raw[k] === undefined) continue;
    if (!isStringArray(raw[k])) bad(`${k} must be an array of non-empty strings`);
    cfg[k] = raw[k];
  }
  if (raw.sign_in !== undefined) {
    const s = raw.sign_in;
    if (Array.isArray(s)) {
      if (!s.length) bad('sign_in must be a non-empty list');
      s.forEach((entry, i) => parseSignInEntry(entry, `sign_in[${i}]`, bad, true));
      s.forEach((entry, i) => {
        const first = s.findIndex((x) => x.prefix === entry.prefix);
        if (first !== i) bad(`sign_in[${i}].prefix duplicates sign_in[${first}].prefix`);
      });
    } else {
      if (!isObject(s)) bad('sign_in must be an object or a non-empty list of objects');
      parseSignInEntry(s, 'sign_in', bad, false);
    }
    cfg.sign_in = s;
  }
  return cfg;
}

export function loadConfig(d, { project, config }) {
  if (!project && !config) return {};
  const text = d.readConfigText(project, config);
  return text === undefined ? {} : parseConfig(text);
}

// A config that cannot be read or is invalid never stops a run: every shot is recorded as not exercised.
function tryConfig(d, o) {
  try {
    return { cfg: loadConfig(d, o), failure: '' };
  } catch (e) {
    if (e instanceof ConfigUnreadableError) return { cfg: {}, failure: 'ui-capture.json unreadable' };
    if (e instanceof ConfigError) return { cfg: {}, failure: `ui-capture.json invalid: ${e.message.replace(/^ui-capture\.json:?\s*/, '')}` };
    throw e;
  }
}

// ---------- pure logic ----------

export function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export const matchesAny = (path, globs) => globs.some((g) => globToRegex(g).test(path));

export function deriveRoute(file) {
  const m = /^app\/(?:(.*)\/)?page\.tsx$/.exec(file);
  if (!m) return undefined;
  const segments = (m[1] ?? '').split('/').filter((s) => s && !/^\(.*\)$/.test(s));
  return `/${segments.join('/')}`;
}

export function detect(files, globs = DEFAULT_UI_GLOBS) {
  const matched = files
    .map((f) => f.trim().replace(/^\.\//, ''))
    .filter(Boolean)
    .filter((f) => matchesAny(f, globs) && !matchesAny(f, UI_EXCLUDES));
  const routes = [...new Set(matched.map(deriveRoute).filter(Boolean))].sort();
  const out = { ui: matched.length > 0, matched, routes };
  if (out.ui && !routes.length) out.note = 'no page routes matched; choose routes from the plan';
  return out;
}

export function isLocalHost(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.test');
}

export function slugify(route) {
  if (route === '/') return 'home';
  return route.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'home';
}

export const fileSlug = (route) => `${slugify(route)}-${createHash('sha1').update(route).digest('hex').slice(0, 6)}`;

export function evidenceDir(env, repo, issue, attempt) {
  const home = env.FACTORY_HOME || join(homedir(), '.factory');
  return join(home, 'evidence', `${repo.replace('/', '-')}-${issue}-a${attempt}`);
}

const entryKey = (e) => `${e.phase}|${e.route}|${e.viewport.name}`;
const pairKey = (e) => `${e.route}|${e.viewport.name}`;

export function upsertEntries(entries, fresh) {
  const out = [...entries];
  for (const e of fresh) {
    const at = out.findIndex((x) => entryKey(x) === entryKey(e));
    if (at >= 0) out[at] = e;
    else out.push(e);
  }
  return out;
}

export function parseEnvFile(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!m || raw.trim().startsWith('#')) continue;
    const quoted = /^(["'])(.*?)\1\s*(?:#.*)?$/.exec(m[2]);
    out[m[1]] = quoted ? quoted[2] : m[2].replace(/\s+#.*$/, '');
  }
  return out;
}

export function readCredentials(env, project, names) {
  if (!ENV_NAME_RE.test(names.email) || !ENV_NAME_RE.test(names.password)) return undefined;
  const file = {};
  // .env.local wins over .env, as in Next.js.
  for (const name of ['.env', '.env.local']) {
    try {
      Object.assign(file, parseEnvFile(readFileSync(join(project, name), 'utf8')));
    } catch {
      /* file missing */
    }
  }
  const email = env[names.email] || file[names.email];
  const password = env[names.password] || file[names.password];
  return email && password ? { email, password } : undefined;
}

function errorText(e) {
  return String(e?.message ?? e).split('\n')[0].slice(0, 200);
}
const sha7 = (sha) => (sha ? String(sha).slice(0, 7) : 'unknown');

// ---------- boundary (git, Playwright, stdin, clock) ----------

export function makeDeps(env = process.env) {
  const git = (project, ...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  // origin/HEAD first, then origin/main: the refs gitInfo and the config read both resolve against.
  const originRefs = (project) => {
    const refs = [];
    try {
      refs.push(git(project, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'));
    } catch {
      /* origin/HEAD not set */
    }
    refs.push('origin/main');
    return refs;
  };
  return {
    env,
    now: () => Date.now(),
    loadPlaywright: async (project) => createRequire(join(project, 'package.json'))('playwright'),
    gitInfo(project) {
      try {
        const sha = git(project, 'rev-parse', 'HEAD');
        const branch = git(project, 'rev-parse', '--abbrev-ref', 'HEAD');
        let ref = 'HEAD';
        let baseSha = sha;
        for (const c of originRefs(project)) {
          try {
            baseSha = git(project, 'merge-base', 'HEAD', c);
            ref = c;
            break;
          } catch {
            /* try the next ref */
          }
        }
        return { sha, branch, base_sha: baseSha, base_ref: ref };
      } catch {
        return { sha: null, branch: null, base_sha: null, base_ref: null };
      }
    },
    // Changed paths between <base> and HEAD, one per line. Throws when git fails (for example an unknown ref).
    changedFiles: (project, base) => git(project, '-c', 'core.quotepath=false', 'diff', '--name-only', `${base}...HEAD`),
    readStdin: () => readFileSync(0, 'utf8'),
    // True only when GitHub says the repo is private. Throws when the check fails.
    repoIsPrivate(repo) {
      const out = execFileSync('gh', ['repo', 'view', repo, '--json', 'isPrivate'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000 });
      return JSON.parse(out).isPrivate === true;
    },
    readConfigText(project, configPath) {
      if (configPath) {
        try {
          return readFileSync(configPath, 'utf8');
        } catch (e) {
          throw new UsageError(`cannot read --config ${configPath}: ${e.code ?? errorText(e)}`);
        }
      }
      // Only "the path is not in that ref" means no config. Every other failure is unreadable.
      try {
        const ref = originRefs(project).find((c) => {
          try {
            git(project, 'rev-parse', '--verify', '--quiet', `${c}^{commit}`);
            return true;
          } catch {
            return false;
          }
        });
        if (!ref) throw new Error('no origin ref');
        if (!git(project, 'ls-tree', '--name-only', ref, '--', '.factory/ui-capture.json')) return undefined;
        return git(project, 'show', `${ref}:.factory/ui-capture.json`);
      } catch {
        throw new ConfigUnreadableError('ui-capture.json unreadable');
      }
    },
  };
}

// ---------- manifest ----------

const manifestPath = (dir) => join(dir, 'manifest.json');
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function readManifest(dir) {
  let text;
  try {
    text = readFileSync(manifestPath(dir), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  if (!Array.isArray(value)) throw new Error(`manifest is corrupt: ${manifestPath(dir)}`);
  return value;
}

// A lock is stale when its owner pid is gone or it is older than staleMs.
function lockIsStale(lock, staleMs) {
  try {
    const pid = Number(/^(\d+)\./.exec(readFileSync(lock, 'utf8'))?.[1]);
    if (pid) {
      try {
        process.kill(pid, 0);
      } catch (e) {
        if (e.code === 'ESRCH') return true;
      }
    }
    return Date.now() - statSync(lock).mtimeMs > staleMs;
  } catch {
    return true;
  }
}

// Read-modify-write under an O_EXCL lockfile holding our token; the new manifest lands through a tmp file and a rename.
export function withManifest(dir, fn, { staleMs = LOCK_STALE_MS, waitMs = LOCK_WAIT_MS } = {}) {
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, 'manifest.lock');
  const token = `${process.pid}.${randomBytes(8).toString('hex')}`;
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      writeFileSync(lock, token, { flag: 'wx' });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (lockIsStale(lock, staleMs)) {
        const moved = `${lock}.stale.${token}`;
        try {
          renameSync(lock, moved);
          rmSync(moved, { force: true });
        } catch {
          /* someone else took it over first */
        }
        continue;
      }
      if (Date.now() > deadline) throw new ManifestLockedError(`manifest is locked: ${lock}`);
      sleepSync(25);
    }
  }
  try {
    const next = fn(readManifest(dir));
    const tmp = `${manifestPath(dir)}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
    renameSync(tmp, manifestPath(dir));
    return next;
  } finally {
    try {
      if (readFileSync(lock, 'utf8') === token) rmSync(lock, { force: true });
    } catch {
      /* lock already gone */
    }
  }
}

export const saveEntries = (dir, fresh, opts) => withManifest(dir, (m) => upsertEntries(m, fresh), opts);

function entryUrl(route, baseUrl) {
  try {
    return new URL(route, baseUrl).href;
  } catch {
    return route;
  }
}

function makeEntry(d, o, git, shot, extra = {}) {
  return {
    phase: o.phase,
    route: shot.route,
    url: entryUrl(shot.route, o.baseUrl),
    viewport: { ...shot.viewport },
    file: null,
    caption: shot.caption,
    sha: git.sha,
    branch: git.branch,
    ...(git.project_sha !== undefined ? { project_sha: git.project_sha } : {}),
    console_errors: { count: 0, first: [] },
    failed_requests: { count: 0, first: [] },
    ignored: { console_errors: { count: 0, first: [] }, failed_requests: { count: 0, first: [] } },
    truncated: false,
    result: 'not-exercised',
    captured_at: new Date(d.now()).toISOString(),
    ...(o.phase === 'before' ? { base_sha: git.base_sha ?? git.sha, base_ref: git.base_ref ?? null } : {}),
    ...extra,
  };
}

// ---------- detect ----------

export function cmdDetect(d, o) {
  let text;
  if (o.base !== undefined) text = d.changedFiles(o.project ?? process.cwd(), o.base);
  else text = o.files === '-' ? d.readStdin() : readFileSync(o.files, 'utf8');
  const cfg = loadConfig(d, o);
  return detect(text.split(/\r?\n/), o.globs.length ? o.globs : cfg.globs ?? DEFAULT_UI_GLOBS);
}

// ---------- capture ----------

class StaleAuthError extends Error {}
class ProofMissingError extends StaleAuthError {}
const PROOF_TIMEOUT_MS = 10_000;

const unfilled = (route) => /\[[^\]]+\]/.test(route.split('?')[0]);
// Request keys: method, pathname, status and the sorted query KEYS, so ids in values do not matter.
const requestKey = (method, url, status) => {
  let path = url;
  let keys = [];
  try {
    const u = new URL(url);
    path = u.pathname;
    keys = [...new Set(u.searchParams.keys())].sort();
  } catch {
    /* keep the raw string */
  }
  return `${method} ${path} ${status}${keys.length ? ` ?${keys.join(',')}` : ''}`;
};

// Console text with the parts that change between loads removed: query strings, ports, hex and digit runs.
export const normConsole = (text) => String(text)
  .replace(/(https?:\/\/[^\s?#'")]+)\?[^\s#'")]*/g, '$1')
  .replace(/:\d{2,5}\b/g, ':<port>')
  .replace(/\b[0-9a-f]{6,}\b/gi, '<hex>')
  .replace(/\d+/g, '<n>');

// An error is new when the matching before entry did not have it: console errors compare by text,
// failed requests by method, path, status and query keys. Without a usable before entry every error is new.
export function newErrors(raw, before) {
  const known = before && before.result !== 'not-exercised' && before.raw ? before.raw : { console: [], failed: [] };
  const consoleNew = raw.console.filter((t) => !known.console.includes(t));
  const failedNew = raw.failed.filter((k) => !known.failed.includes(k));
  return {
    new_errors: { console_errors: consoleNew.length, failed_requests: failedNew.length },
    pre_existing: raw.console.length + raw.failed.length - consoleNew.length - failedNew.length,
  };
}

// The object form keeps auth/state.json; a list entry gets state-<slug of its prefix>.json.
function authFiles(dir, s) {
  const name = s.prefix === undefined ? 'state' : `state-${fileSlug(s.prefix)}`;
  return { file: join(dir, 'auth', `${name}.json`), metaFile: join(dir, 'auth', `${name}.meta.json`) };
}

// Never logs or returns the password: every failure collapses to undefined.
async function ensureAuth(ctx, browser, s) {
  const { d, o, dir } = ctx;
  const { file, metaFile } = authFiles(dir, s);
  if (existsSync(file)) {
    let sameOrigin = false;
    try {
      sameOrigin = JSON.parse(readFileSync(metaFile, 'utf8')).origin === new URL(o.baseUrl).origin;
    } catch {
      /* no usable sidecar */
    }
    if (sameOrigin) return file;
    rmSync(file, { force: true });
    rmSync(metaFile, { force: true });
  }
  const creds = readCredentials(d.env, o.project, { email: s.env_email, password: s.env_password });
  if (!creds) return undefined;
  let context;
  try {
    context = await browser.newContext({ viewport: { width: DESKTOP.width, height: DESKTOP.height }, bypassCSP: true });
    const page = await context.newPage();
    // The page itself never navigates off the local host while credentials are typed. Subframes,
    // scripts and XHR (a Turnstile widget, for one) pass through.
    await context.route('**', (route) => {
      const req = route.request();
      const url = req.url();
      const offHost = !isLocalHost(url) && !/^(data|blob|about):/.test(url);
      return offHost && req.isNavigationRequest() && req.frame() === page.mainFrame() ? route.abort() : route.continue();
    });
    const base = new URL(o.baseUrl);
    const signInUrl = new URL(s.path, base);
    if (signInUrl.origin !== base.origin) return undefined;
    const onBase = () => isLocalHost(page.url()) && new URL(page.url()).origin === base.origin;
    await page.goto(signInUrl.href, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
    if (!onBase()) return undefined;
    await page.fill(s.email_selector, creds.email);
    await page.fill(s.password_selector, creds.password);
    await page.waitForFunction(
      (sel) => {
        const b = document.querySelector(sel);
        return Boolean(b) && !b.disabled;
      },
      s.submit_selector,
      { timeout: SUBMIT_ENABLED_TIMEOUT_MS }
    );
    if (!onBase()) return undefined;
    await page.click(s.submit_selector);
    await page.waitForURL((u) => !onSignInEntry(s, String(u)), { timeout: POST_SUBMIT_TIMEOUT_MS });
    const proof = typeof s.signed_in === 'string' ? page.locator(s.signed_in) : page.getByRole(s.signed_in.role, { name: s.signed_in.name });
    await proof.waitFor({ state: 'visible', timeout: POST_SUBMIT_TIMEOUT_MS });
    if (!onBase()) return undefined;
    const state = await context.storageState();
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
    chmodSync(file, 0o600);
    writeFileSync(metaFile, JSON.stringify({ origin: base.origin }), { mode: 0o600 });
    return file;
  } catch {
    return undefined;
  } finally {
    await context?.close().catch(() => {});
  }
}

// The sign-in page itself or anything below it, never a sibling that shares the prefix.
export function onSignInEntry(entry, url) {
  try {
    const path = entry.path;
    const pathname = new URL(url).pathname;
    return pathname === path || pathname.startsWith(path.endsWith('/') ? path : `${path}/`);
  } catch {
    return false;
  }
}

const signInEntries = (cfg) => (Array.isArray(cfg.sign_in) ? cfg.sign_in : cfg.sign_in ? [cfg.sign_in] : []);

export const onSignIn = (cfg, url) => signInEntries(cfg).some((entry) => onSignInEntry(entry, url));

// The sign_in entry a route uses: the object for every route, or the list entry with the longest
// prefix that holds the route's path on a path boundary. Undefined means the route is not signed in.
export function signInFor(cfg, route, baseUrl = 'http://localhost') {
  if (!Array.isArray(cfg.sign_in)) return cfg.sign_in;
  const { pathname } = new URL(route, baseUrl);
  const holds = (prefix) => prefix === '/' || pathname === prefix || pathname.startsWith(`${prefix}/`);
  return cfg.sign_in
    .filter((entry) => holds(entry.prefix))
    .reduce((best, entry) => (!best || entry.prefix.length > best.prefix.length ? entry : best), undefined);
}

async function dismissConsent(cfg, page) {
  if (!cfg.consent_button) return;
  try {
    const button = page.getByRole('button', { name: cfg.consent_button }).first();
    await button.waitFor({ state: 'visible', timeout: CONSENT_TIMEOUT_MS });
    await button.click();
  } catch {
    /* no banner */
  }
}

async function shootOne(ctx, context, shot, before, signIn) {
  const { d, o, cfg, git, dir } = ctx;
  const page = await context.newPage();
  const collect = () => ({ consoleErrors: [], failed: [], ignoredConsole: [], ignoredFailed: [] });
  let cur = collect();
  // Ignore patterns match request URLs and console message location URLs, never message text.
  const ignoreUrl = (url) => Boolean(url) && ctx.ignoreRequests.some((s) => String(url).includes(s));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    (ignoreUrl(m.location?.()?.url) ? cur.ignoredConsole : cur.consoleErrors).push(m.text());
  });
  page.on('pageerror', (err) => void cur.consoleErrors.push(errorText(err)));
  const noteFailure = (url, status, method) => (ignoreUrl(url) ? cur.ignoredFailed : cur.failed).push({ url, status, method: method || 'GET' });
  page.on('response', (r) => {
    if (r.status() >= 400) noteFailure(r.url(), r.status(), r.request?.().method?.());
  });
  page.on('requestfailed', (r) => noteFailure(r.url(), 0, r.method?.()));
  try {
    const target = new URL(shot.route, o.baseUrl);
    if (target.origin !== new URL(o.baseUrl).origin) throw new Error('route resolves off-host');
    await page.goto(target.href, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
    if (!isLocalHost(page.url())) throw new Error('redirected off-host');
    if (signIn && !onSignInEntry(signIn, target.href) && onSignInEntry(signIn, page.url())) throw new StaleAuthError();
    await page.evaluate(() => document.fonts.ready);
    const settle = async () => {
      await page.waitForLoadState('networkidle', { timeout: IDLE_TIMEOUT_MS }).catch(() => {});
      await dismissConsent(cfg, page);
      await page.addStyleTag({ content: ctx.css });
    };
    await settle();
    if (signIn && !onSignInEntry(signIn, target.href)) {
      const phone = shot.viewport.name === PHONE.name;
      const si = (phone && signIn.signed_in_phone) || signIn.signed_in;
      const proof = typeof si === 'string' ? page.locator(si) : page.getByRole(si.role, { name: si.name });
      const opener = phone && signIn.open;
      try {
        if (opener) await page.getByRole('button', { name: opener }).first().click({ timeout: PROOF_TIMEOUT_MS });
        await proof.first().waitFor({ state: 'visible', timeout: PROOF_TIMEOUT_MS });
      } catch {
        throw new ProofMissingError('signed-in state not confirmed');
      }
      if (opener) {
        // A menu that failed to close cannot be told from one that never opened, so always start from a fresh load.
        await page.reload({ waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
        await settle();
      }
    }
    const height = Number(await page.evaluate(() => document.documentElement.scrollHeight));
    const cap = shot.viewport.height * MAX_SCREENS;
    const truncated = height > cap;
    const file = `${o.phase}/${fileSlug(shot.route)}-${shot.viewport.name}.png`;
    mkdirSync(join(dir, o.phase), { recursive: true });
    await page.screenshot({
      path: join(dir, file),
      fullPage: true,
      ...(truncated ? { clip: { x: 0, y: 0, width: shot.viewport.width, height: cap } } : {}),
      animations: 'disabled',
      scale: 'css',
      mask: ctx.masks.map((s) => page.locator(s)),
    });
    if (o.phase === 'before') {
      // The baseline is the union of both loads, so a request that fires only sometimes is in it.
      const first = cur;
      cur = collect();
      await page.reload({ waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
      await settle();
      const union = (a, b, key) => [...a, ...b.filter((x) => !a.some((y) => key(y) === key(x)))];
      const second = cur;
      cur = {
        consoleErrors: union(first.consoleErrors, second.consoleErrors, normConsole),
        failed: union(first.failed, second.failed, (f) => requestKey(f.method, f.url, f.status)),
        ignoredConsole: union(first.ignoredConsole, second.ignoredConsole, (t) => t),
        ignoredFailed: union(first.ignoredFailed, second.ignoredFailed, (f) => `${f.url}|${f.status}`),
      };
    }
    const { consoleErrors, failed, ignoredConsole, ignoredFailed } = cur;
    const toRaw = (c) => ({ console: c.consoleErrors.map(normConsole), failed: c.failed.map((f) => requestKey(f.method, f.url, f.status)) });
    const urlStatus = (list) => list.slice(0, 3).map(({ url, status }) => ({ url, status }));
    const raw = toRaw(cur);
    let gate = o.phase === 'after' ? newErrors(raw, before) : undefined;
    let flaky;
    if (gate && gate.new_errors.console_errors + gate.new_errors.failed_requests > 0) {
      // An error is new only when both loads show it; one-load errors are flaky, not a failure.
      const known = before && before.result !== 'not-exercised' && before.raw ? before.raw : { console: [], failed: [] };
      const fresh = (r) => ({ console: r.console.filter((t) => !known.console.includes(t)), failed: r.failed.filter((k) => !known.failed.includes(k)) });
      const first = fresh(raw);
      cur = collect();
      await page.reload({ waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
      await settle();
      const second = fresh(toRaw(cur));
      const both = (a, b) => a.filter((x) => b.includes(x));
      const only = (a, b) => [...a.filter((x) => !b.includes(x)), ...b.filter((x) => !a.includes(x))];
      const newConsole = both(first.console, second.console);
      const newFailed = both(first.failed, second.failed);
      const flakyList = [...only(first.console, second.console), ...only(first.failed, second.failed)];
      gate = {
        new_errors: { console_errors: newConsole.length, failed_requests: newFailed.length },
        pre_existing: gate.pre_existing,
      };
      flaky = { count: flakyList.length, first: flakyList.slice(0, 3) };
    }
    const bad = gate ? gate.new_errors.console_errors + gate.new_errors.failed_requests : consoleErrors.length + failed.length;
    return makeEntry(d, o, git, shot, {
      file,
      truncated,
      console_errors: { count: consoleErrors.length, first: consoleErrors.slice(0, 3) },
      failed_requests: { count: failed.length, first: urlStatus(failed) },
      ignored: {
        console_errors: { count: ignoredConsole.length, first: ignoredConsole.slice(0, 3) },
        failed_requests: { count: ignoredFailed.length, first: urlStatus(ignoredFailed) },
      },
      raw,
      ...gate,
      ...(gate ? { flaky: flaky ?? { count: 0, first: [] } } : {}),
      result: bad ? 'fail' : 'pass',
    });
  } finally {
    await page.close().catch(() => {});
  }
}

export async function cmdCapture(d, o0) {
  const loaded = tryConfig(d, o0);
  const { cfg } = loaded;
  let configFailure = loaded.failure;
  const baseUrl = o0.baseUrl ?? cfg.base_url;
  if (!baseUrl && !configFailure) {
    if (!Object.keys(cfg).length) throw new UsageError('--base-url is required when ui-capture.json has no base_url');
    configFailure = 'ui-capture.json invalid: base_url missing';
  }
  const o = { ...o0, baseUrl, phone: o0.phone || cfg.phone === true };
  const dir = evidenceDir(d.env, o.repo, o.issue, o.attempt);
  const git = d.gitInfo(o.shaFrom ?? o.project);
  if (o.shaFrom) git.project_sha = d.gitInfo(o.project).sha;
  const viewports = o.phone ? [DESKTOP, PHONE] : [DESKTOP];
  const allShots = [];
  o.routes.forEach((route, i) => {
    for (const viewport of viewports) {
      allShots.push({
        route,
        viewport,
        caption: o.captions[i] ?? (o.phase === 'mockup' ? MOCKUP_CAPTION : `${route} (${viewport.name})`),
      });
    }
  });
  const shots = allShots.filter((s) => !unfilled(s.route));
  const entries = allShots
    .filter((s) => unfilled(s.route))
    .map((s) => makeEntry(d, o, git, s, { reason: 'route has unfilled segment' }));
  const fillRest = (reason) => {
    for (const s of shots) {
      if (!entries.some((e) => e.route === s.route && e.viewport.name === s.viewport.name)) entries.push(makeEntry(d, o, git, s, { reason }));
    }
  };
  const ctx = {
    d, o, cfg, git, dir,
    masks: [...(cfg.masks ?? []), ...o.masks],
    ignoreRequests: [...(cfg.ignore_requests ?? []), ...o.ignoreRequests],
    css: [ANIMATION_CSS, ...(cfg.hide_css ?? [])].join('\n'),
  };
  const prior = readManifest(dir);
  const beforeFor = (shot) => prior.find((e) => e.phase === 'before' && e.route === shot.route && e.viewport.name === shot.viewport.name);
  let browser;

  const runShots = async () => {
    if (!shots.length) return;
    if (configFailure) return fillRest(configFailure);
    if (o.shaFrom && git.sha === null) return fillRest('sha-from unreadable');
    if (!isLocalHost(o.baseUrl)) return fillRest('host not local');
    if (o.signIn && !cfg.sign_in) return fillRest('no sign-in config');
    let pw;
    try {
      pw = await d.loadPlaywright(o.playwrightFrom ?? o.project);
    } catch (e) {
      return fillRest(`playwright unavailable: ${errorText(e)}`);
    }
    try {
      browser = await pw.chromium.launch();
    } catch (e) {
      return fillRest(`browser launch failed: ${errorText(e)}`);
    }
    const entryOf = (shot) => (o.signIn ? signInFor(cfg, shot.route, o.baseUrl) : undefined);
    const states = new Map();
    const authFailed = new Set();
    for (const s of new Set(shots.map(entryOf).filter(Boolean))) {
      const state = await ensureAuth(ctx, browser, s);
      if (state) states.set(s, state);
      else authFailed.add(s);
    }
    if (shots.every((s) => authFailed.has(entryOf(s)))) return fillRest('sign-in failed');
    const openContext = (viewport, s) => browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      reducedMotion: 'reduce',
      bypassCSP: true,
      ...(s && states.has(s) ? { storageState: states.get(s) } : {}),
    });
    for (const viewport of viewports) {
      const viewportShots = shots.filter((s) => s.viewport === viewport);
      const contexts = new Map();
      for (const shot of viewportShots) {
        const signIn = entryOf(shot);
        if (authFailed.has(signIn)) {
          entries.push(makeEntry(d, o, git, shot, { reason: 'sign-in failed' }));
          continue;
        }
        if (!contexts.has(signIn)) {
          try {
            contexts.set(signIn, await openContext(viewport, signIn));
          } catch (e) {
            entries.push(makeEntry(d, o, git, shot, { reason: errorText(e) }));
            continue;
          }
        }
        const shoot = () => shootOne(ctx, contexts.get(signIn), shot, beforeFor(shot), signIn);
        try {
          entries.push(await shoot());
        } catch (e) {
          if (!(e instanceof StaleAuthError)) {
            entries.push(makeEntry(d, o, git, shot, { reason: errorText(e) }));
            continue;
          }
          rmSync(authFiles(dir, signIn).file, { force: true });
          const state = await ensureAuth(ctx, browser, signIn);
          if (!state) {
            authFailed.add(signIn);
            entries.push(makeEntry(d, o, git, shot, { reason: 'sign-in failed' }));
            continue;
          }
          states.set(signIn, state);
          await contexts.get(signIn).close().catch(() => {});
          contexts.delete(signIn);
          try {
            contexts.set(signIn, await openContext(viewport, signIn));
            entries.push(await shoot());
          } catch (e2) {
            // Only ensureAuth failing stops the entry. A proof miss or a sign-in redirect here fails this shot alone.
            const reason = e2 instanceof ProofMissingError ? 'signed-in state not confirmed' : e2 instanceof StaleAuthError ? 'sign-in failed' : errorText(e2);
            entries.push(makeEntry(d, o, git, shot, { reason }));
          }
        }
      }
      for (const context of contexts.values()) await context.close().catch(() => {});
    }
  };

  try {
    await runShots();
  } catch (e) {
    fillRest(errorText(e));
  } finally {
    await browser?.close().catch(() => {});
  }
  let saveFailure = '';
  try {
    saveEntries(dir, entries, d.lockOpts);
  } catch (e) {
    saveFailure = e instanceof ManifestLockedError ? 'manifest locked' : errorText(e);
  }
  return {
    evidence_dir: dir,
    shots: entries.map((e) => ({
      phase: e.phase,
      route: e.route,
      viewport: e.viewport.name,
      ...(saveFailure ? { result: 'not-exercised', reason: saveFailure } : { result: e.result, ...(e.reason ? { reason: e.reason } : {}) }),
    })),
  };
}

// ---------- compose ----------

const exercised = (e) => Boolean(e && e.result !== 'not-exercised' && e.file);

export function composePairs(entries, dir) {
  const pairs = [];
  const present = (e) => exercised(e) && (!dir || existsSync(join(dir, e.file)));
  for (const after of entries.filter((e) => e.phase === 'after')) {
    const before = entries.find((e) => e.phase === 'before' && pairKey(e) === pairKey(after));
    if (present(before) && present(after)) pairs.push({ before, after });
  }
  return pairs;
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function compareHtml({ before, after }, dir) {
  const cell = (label, e) => `<div class="c"><div class="l">${esc(label)}</div><img src="${esc(pathToFileURL(join(dir, e.file)).href)}"></div>`;
  return `<!doctype html><meta charset="utf-8"><style>
body{margin:0;display:flex;font:600 20px system-ui,sans-serif}
.c{width:50%}.l{padding:12px 16px;background:#f3f3f3;border-bottom:1px solid #ccc}
img{display:block;width:100%}
</style>${cell(`Before: main ${sha7(before.base_sha ?? before.sha)}`, before)}${cell(`After: ${after.branch ?? 'unknown'} ${sha7(after.sha)}`, after)}`;
}

export async function cmdCompose(d, o) {
  const dir = evidenceDir(d.env, o.repo, o.issue, o.attempt);
  const git = d.gitInfo(o.project);
  const { failure: configFailure } = tryConfig(d, o);
  const lockedResult = (e) => {
    const reason = e instanceof ManifestLockedError ? 'manifest locked' : errorText(e);
    let found = [];
    try {
      found = composePairs(readManifest(dir), dir);
    } catch {
      /* nothing readable to list */
    }
    return { evidence_dir: dir, composed: found.map((p) => ({ route: p.after.route, viewport: p.after.viewport.name, result: 'not-exercised', reason })) };
  };
  let kept;
  try {
    kept = withManifest(dir, (m) => {
      const live = new Set(composePairs(m, dir).map((p) => pairKey(p.after)));
      return m.filter((e) => {
        if (e.phase !== 'compare' || live.has(pairKey(e))) return true;
        if (e.file && FILE_RE.test(e.file)) rmSync(join(dir, e.file), { force: true });
        return false;
      });
    }, d.lockOpts);
  } catch (e) {
    return lockedResult(e);
  }
  const pairs = composePairs(kept, dir);
  if (!pairs.length) return { evidence_dir: dir, composed: [] };
  const mk = (pair, extra) => ({
    phase: 'compare',
    route: pair.after.route,
    url: pair.after.url,
    viewport: pair.after.viewport,
    file: null,
    truncated: Boolean(pair.before.truncated || pair.after.truncated),
    caption: `${pair.after.route} (${pair.after.viewport.name}), before and after`,
    sha: pair.after.sha ?? git.sha,
    branch: pair.after.branch ?? git.branch,
    console_errors: { count: 0, first: [] },
    failed_requests: { count: 0, first: [] },
    result: 'not-exercised',
    captured_at: new Date(d.now()).toISOString(),
    ...extra,
  });
  const entries = [];
  const fillRest = (reason) => {
    for (const p of pairs) if (!entries.some((e) => pairKey(e) === pairKey(p.after))) entries.push(mk(p, { reason }));
  };
  let browser;
  let tmp;
  const runPairs = async () => {
    if (configFailure) return fillRest(configFailure);
    let pw;
    try {
      pw = await d.loadPlaywright(o.playwrightFrom ?? o.project);
    } catch (e) {
      return fillRest(`playwright unavailable: ${errorText(e)}`);
    }
    try {
      browser = await pw.chromium.launch();
    } catch (e) {
      return fillRest(`browser launch failed: ${errorText(e)}`);
    }
    tmp = mkdtempSync(join(tmpdir(), 'capture-ui-'));
    for (const pair of pairs) {
      try {
        const htmlPath = join(tmp, 'compare.html');
        writeFileSync(htmlPath, compareHtml(pair, dir));
        const file = `compare/${fileSlug(pair.after.route)}-${pair.after.viewport.name}.png`;
        mkdirSync(join(dir, 'compare'), { recursive: true });
        const page = await browser.newPage({ viewport: { width: pair.after.viewport.width, height: pair.after.viewport.height } });
        try {
          await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
          await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), undefined, { timeout: IMAGES_TIMEOUT_MS });
          await page.screenshot({ path: join(dir, file), fullPage: true });
        } finally {
          await page.close().catch(() => {});
        }
        entries.push(mk(pair, { file, result: 'pass' }));
      } catch (e) {
        entries.push(mk(pair, { reason: errorText(e) }));
      }
    }
  };
  try {
    await runPairs();
  } catch (e) {
    fillRest(errorText(e));
  } finally {
    await browser?.close().catch(() => {});
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
  try {
    saveEntries(dir, entries, d.lockOpts);
  } catch (e) {
    return lockedResult(e);
  }
  return {
    evidence_dir: dir,
    composed: entries.map((e) => ({ route: e.route, viewport: e.viewport.name, result: e.result, ...(e.reason ? { reason: e.reason } : {}) })),
  };
}

// ---------- markdown ----------

const plain = (s) => String(s ?? '').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').replace(/[[\]\\`<>]/g, '').trim();
const codeSpan = (s) => `\`${String(s ?? '').replace(/`/g, '').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()}\``;
const rel = (e) => `./${e.file}`;
const shotLabel = (e) => `${codeSpan(e.route)} (${plain(e.viewport.name)})`;
const image = (e) => `![${plain(e.caption)}${e.truncated ? TRUNCATED_CAPTION_SUFFIX : ''}](${rel(e)})`;
const notExercisedBullet = (e) => `- ${shotLabel(e)}: not exercised, ${plain(e.reason) || 'no reason recorded'}`;

const PUBLIC_REASON = 'repository is public, images not attached';
const UNKNOWN_REASON = 'repository visibility unknown, images not attached';

// Returns null when images may be attached (private repo), else the reason they may not.
function imageBlockReason(d, repo) {
  try {
    return d.repoIsPrivate(repo) === true ? null : PUBLIC_REASON;
  } catch {
    return UNKNOWN_REASON;
  }
}

function planBody(entries, noImages) {
  const before = entries.filter((e) => e.phase === 'before');
  const mockup = entries.filter((e) => e.phase === 'mockup');
  const out = [];
  const section = (title, list, intro) => {
    if (!list.length) return;
    out.push(`### ${title}`, '');
    if (intro) out.push(intro, '');
    for (const e of list) {
      if (exercised(e) && !noImages) out.push(shotLabel(e), '', image(e), '');
      else out.push(notExercisedBullet(exercised(e) ? { ...e, reason: noImages } : e));
    }
    out.push('');
  };
  section(`Current state (main ${sha7(before.map((e) => e.base_sha ?? e.sha).find(Boolean))})`, before);
  section('Mockup', mockup, `_${MOCKUP_CAPTION}_`);
  return out;
}

function prBody(entries, noImages) {
  const before = entries.filter((e) => e.phase === 'before');
  const after = entries.filter((e) => e.phase === 'after');
  const afterFor = (e) => after.find((a) => pairKey(a) === pairKey(e));
  const compare = entries.filter((e) => {
    const a = afterFor(e);
    return e.phase === 'compare' && exercised(e) && exercised(a) && a.sha === e.sha;
  });
  const out = ['### Before and after', ''];
  const composed = new Set(compare.map(pairKey));
  const withheld = [];
  for (const e of compare) {
    if (noImages) withheld.push({ ...e, reason: noImages });
    else out.push(shotLabel(e), '', image(e), '');
  }
  for (const e of after.filter((a) => exercised(a) && !composed.has(pairKey(a)))) {
    if (noImages) {
      withheld.push({ ...e, reason: noImages });
      continue;
    }
    const b = before.find((x) => pairKey(x) === pairKey(e) && exercised(x));
    out.push(shotLabel(e), '');
    if (b) out.push(`Before: ${image(b)}`, '');
    out.push(`After: ${image(e)}`, '');
  }
  out.push('### UI verification', '');
  const rows = after.filter(exercised);
  if (rows.length) {
    out.push('| Page | Viewport | New console errors | New failed requests | Pre-existing | Flaky | Result | Head SHA |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const e of rows) {
      const n = e.new_errors ?? { console_errors: e.console_errors.count, failed_requests: e.failed_requests.count };
      out.push(`| ${codeSpan(e.route).replace(/\|/g, '\\|')} | ${plain(e.viewport.name)} | ${n.console_errors} | ${n.failed_requests} | ${e.pre_existing ?? 0} | ${e.flaky?.count ?? 0} | ${plain(e.result)} | ${sha7(e.sha)} |`);
    }
    out.push('');
  }
  out.push('Playwright traces: none recorded.', '');
  const skipped = entries.filter((e) => ['before', 'after', 'compare'].includes(e.phase) && !exercised(e));
  for (const line of new Set([...withheld, ...skipped].map(notExercisedBullet))) out.push(line);
  return out;
}

const shq = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

export function imageRefs(text) {
  return [...text.replace(/`[^`\n]*`/g, '').matchAll(/!\[[^\]]*\]\(([^)]*)\)/g)].map((m) => m[1]);
}

export function cmdMarkdown(d, o) {
  const dir = evidenceDir(d.env, o.repo, o.issue, o.attempt);
  const phases = o.for === 'plan' ? ['before', 'mockup'] : ['before', 'after', 'compare'];
  const entries = readManifest(dir).filter((e) => phases.includes(e.phase));
  const remote = entries.find((e) => exercised(e) && !isLocalHost(e.url));
  if (remote) throw new RefusalError(`refusing to write markdown: image for ${remote.phase} ${plain(remote.route)} was captured from non-local host ${plain(remote.url)}`);

  const noImages = imageBlockReason(d, o.repo);
  const lines = o.for === 'plan' ? planBody(entries, noImages) : prBody(entries, noImages);
  const text = `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;

  const files = [...new Set(entries.filter(exercised).map((e) => e.file))];
  const badFile = files.find((f) => !FILE_RE.test(f));
  if (badFile) throw new RefusalError(`refusing to attach unexpected path: ${plain(badFile)}`);
  const allowed = new Set(files.map((f) => `./${f}`));
  const attach = noImages ? [] : [...new Set(imageRefs(text))];
  if (noImages && imageRefs(text).length) throw new RefusalError('refusing to write markdown: images present for a repository that is not private');
  if (attach.some((r) => !allowed.has(r))) {
    throw new RefusalError('refusing to write markdown: an image reference in the body is not a captured file');
  }

  mkdirSync(dir, { recursive: true });
  const fragmentFile = join(dir, `images-${o.for}.md`);
  writeFileSync(fragmentFile, text);
  const attachArgs = attach.map((a) => `--attach ${shq(a)}`).join(' ');
  const gh = o.for === 'plan'
    ? `gh issue comment ${o.issue} --repo ${o.repo} --body-file <body.md>`
    : `gh pr create --repo ${o.repo} --title <title> --base main --head <branch> --body-file <body.md>`;
  const stdout = [
    `images: ${fragmentFile}`,
    ...attach.map((a) => `attach: ${a}`),
    `# The run merges images-${o.for}.md into its own body file and passes that file as <body.md> (a path relative to the evidence dir).`,
    `cd ${shq(dir)} && ${gh}${attachArgs ? ` ${attachArgs}` : ''}`,
  ].join('\n');
  return { fragment_file: fragmentFile, attach, stdout };
}

// ---------- CLI ----------

const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const FLAGS = {
  detect: ['--files', '--base', '--glob', '--project', '--config'],
  capture: ['--repo', '--issue', '--attempt', '--phase', '--base-url', '--route', '--phone', '--sign-in', '--mask', '--ignore-request', '--project', '--caption', '--config', '--sha-from', '--playwright-from'],
  compose: ['--repo', '--issue', '--attempt', '--project', '--playwright-from'],
  markdown: ['--repo', '--issue', '--attempt', '--for'],
};
const BOOLEAN_FLAGS = ['--phone', '--sign-in'];

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  if (!FLAGS[cmd]) throw new UsageError('command must be detect, capture, compose or markdown');
  const o = { cmd, globs: [], routes: [], masks: [], ignoreRequests: [], captions: [], attempt: 1, phone: false, signIn: false };
  const positive = (f, v) => {
    if (!/^[1-9]\d*$/.test(v)) throw new UsageError(`bad ${f} value: ${v}`);
    return Number(v);
  };
  for (let i = 0; i < rest.length; i++) {
    const f = rest[i];
    if (!FLAGS[cmd].includes(f)) throw new UsageError(`unknown flag: ${f}`);
    if (BOOLEAN_FLAGS.includes(f)) {
      if (f === '--phone') o.phone = true;
      else o.signIn = true;
      continue;
    }
    if (i + 1 >= rest.length) throw new UsageError(`${f} needs a value`);
    const v = rest[++i];
    if (f === '--files') o.files = v;
    else if (f === '--base') {
      if (!v || v.startsWith('-') || /[\s\x00-\x1f\x7f]/.test(v)) throw new UsageError(`bad --base: ${JSON.stringify(v)}`);
      o.base = v;
    }
    else if (f === '--glob') o.globs.push(v);
    else if (f === '--repo') {
      if (!REPO_RE.test(v)) throw new UsageError(`bad repo: ${v}`);
      o.repo = v;
    } else if (f === '--issue') o.issue = positive(f, v);
    else if (f === '--attempt') o.attempt = positive(f, v);
    else if (f === '--phase') {
      if (!['before', 'after', 'mockup'].includes(v)) throw new UsageError('--phase must be before, after or mockup');
      o.phase = v;
    } else if (f === '--base-url') o.baseUrl = parseBaseUrl(v);
    else if (f === '--route') {
      if (!isSafePath(v)) throw new UsageError(`bad --route: ${JSON.stringify(v)}`);
      o.routes.push(v);
    } else if (f === '--mask') o.masks.push(v);
    else if (f === '--ignore-request') {
      if (!v.trim()) throw new UsageError('--ignore-request must not be empty');
      o.ignoreRequests.push(v);
    }
    else if (f === '--caption') o.captions.push(v);
    else if (f === '--project') o.project = v;
    else if (f === '--sha-from') o.shaFrom = v;
    else if (f === '--playwright-from') o.playwrightFrom = v;
    else if (f === '--config') o.config = v;
    else if (f === '--for') {
      if (!['plan', 'pr'].includes(v)) throw new UsageError('--for must be plan or pr');
      o.for = v;
    }
  }
  if (cmd === 'detect') {
    if (!o.files && o.base === undefined) throw new UsageError('--files or --base is required');
    if (o.files !== undefined && o.base !== undefined) throw new UsageError('use --files or --base, not both');
  }
  if (cmd !== 'detect') {
    if (!o.repo) throw new UsageError('--repo is required');
    if (o.issue === undefined) throw new UsageError('--issue is required');
  }
  if (cmd === 'capture') {
    for (const [flag, key] of [['--phase', 'phase'], ['--project', 'project']]) {
      if (!o[key]) throw new UsageError(`${flag} is required`);
    }
    if (!o.routes.length) throw new UsageError('at least one --route is required');
    if (o.captions.length > o.routes.length) throw new UsageError('more --caption flags than --route flags');
  }
  if (cmd === 'compose' && !o.project) throw new UsageError('--project is required');
  if (cmd === 'markdown' && !o.for) throw new UsageError('--for is required');
  return o;
}

// Resolves to the text the CLI prints on stdout.
export async function main(argv, d = makeDeps()) {
  if (argv[0] === '--help' || argv[0] === '-h') return USAGE;
  const o = parseArgs(argv);
  if (o.cmd === 'detect') return JSON.stringify(cmdDetect(d, o));
  if (o.cmd === 'capture') return JSON.stringify(await cmdCapture(d, o));
  if (o.cmd === 'compose') return JSON.stringify(await cmdCompose(d, o));
  return cmdMarkdown(d, o).stdout;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    console.log(await main(process.argv.slice(2)));
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`usage error: ${e.message}\n${USAGE}`);
      process.exit(2);
    }
    if (e instanceof RefusalError) {
      console.error(`capture-ui: ${e.message}`);
      process.exit(1);
    }
    console.error(`capture-ui failed: ${e?.message || e}`);
    process.exit(1);
  }
}
