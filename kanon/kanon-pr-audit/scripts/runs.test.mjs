// node --test kanon/kanon-pr-audit/scripts/runs.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { quote } from './app-router.mjs';
import { NEVER_AUDITED } from './changes.mjs';
import { TRIGGERS, contentHits, countsFile, main, pathSubjects } from './runs.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillDir = path.join(here, '..');
const runsScript = path.join(here, 'runs.mjs');
const findingsScript = path.join(here, 'findings.mjs');
const kanon = path.join(here, '..', '..');
// No background git maintenance in the test repositories, see tests/gitconfig.
const gitconfig = path.join(here, '..', '..', '..', 'tests', 'gitconfig');
process.env.GIT_CONFIG_GLOBAL = gitconfig;

const scratch = mkdtempSync(path.join(tmpdir(), 'kanon-runs-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;

const gitIn = (cwd, args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const put = (dir, files) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
};
// A repository with `files` committed; `base` is that commit.
const repoWith = (files) => {
  const dir = path.join(scratch, `repo-${counter++}`);
  mkdirSync(dir);
  gitIn(dir, ['init', '-q', '-b', 'main']);
  put(dir, files);
  gitIn(dir, ['add', '-A']);
  gitIn(dir, ['commit', '-q', '-m', 'base']);
  return { dir, base: gitIn(dir, ['rev-parse', 'HEAD']) };
};
const commit = (dir, files, { remove = [], move = [] } = {}) => {
  put(dir, files);
  for (const file of remove) rmSync(path.join(dir, file));
  for (const [from, to] of move) {
    mkdirSync(path.dirname(path.join(dir, to)), { recursive: true });
    gitIn(dir, ['mv', from, to]);
  }
  gitIn(dir, ['add', '-A']);
  gitIn(dir, ['commit', '-q', '-m', 'change']);
};
const lines = (n, prefix = 'line') => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join('\n') + '\n';

// The three lines of the output, and the whole run.
const decide = (repo, extra = [], mode = ['--head', 'HEAD']) => {
  const r = spawnSync('node', [runsScript, '--repo', repo.dir, '--base', repo.base, ...mode, ...extra], { encoding: 'utf8' });
  const out = r.stdout.split('\n');
  const line = (label) => out.find((l) => l.startsWith(label))?.slice(label.length);
  return { status: r.status, stderr: r.stderr, stdout: r.stdout, runs: line('Runs: '), why: line('Why: '), ready: line('Arguments for findings.mjs: ') };
};

// ---- the list ------------------------------------------------------------------------------

test('the list is one JSON file with subjects, words, patterns that carry an example, and the file kinds that never count', () => {
  assert.deepEqual(TRIGGERS.subjects, ['sign-in', 'access', 'money']);
  assert.deepEqual(Object.keys(TRIGGERS.path_words), TRIGGERS.subjects);
  assert.deepEqual(Object.keys(TRIGGERS.content_patterns), TRIGGERS.subjects);
  for (const subject of Object.keys(TRIGGERS.path_endings)) assert.ok(TRIGGERS.subjects.includes(subject), subject);
  for (const word of ['auth', 'session', 'sign-in', 'login', 'permission', 'policy', 'role', 'payment', 'billing', 'invoice', 'checkout']) {
    assert.ok(Object.values(TRIGGERS.path_words).flat().includes(word), word);
  }
  for (const [subject, patterns] of Object.entries(TRIGGERS.content_patterns)) {
    for (const { name, pattern, example } of patterns) {
      assert.ok(name && pattern && example, `${subject}: ${name}`);
      assert.match(example, new RegExp(pattern), `${subject}: ${name}`);
    }
  }
  assert.deepEqual(JSON.parse(readFileSync(path.join(skillDir, 'references', 'two-run-triggers.json'), 'utf8')), TRIGGERS);
  // SKILL.md points at the list and does not sum up its keys.
  const skill = readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
  assert.ok(skill.includes('(`references/two-run-triggers.json` holds the list)'));
  assert.ok(!skill.includes('lists the path words and the API calls'));
});

test('path words match whole words and their forms, across every way a name is written', () => {
  const hits = (file) => pathSubjects(file);
  for (const [file, subjects] of Object.entries({
    'src/auth/guard.ts': ['sign-in', 'access'],
    'app/Http/Controllers/Auth/LoginController.php': ['sign-in'],
    'app/(auth)/page.tsx': ['sign-in'],
    'app/[session]/page.tsx': ['sign-in'],
    'app/@auth/default.tsx': ['sign-in'],
    'src/OAuth2Callback.ts': ['sign-in'],
    'src/oauth.ts': ['sign-in'],
    'src/auth0.ts': ['sign-in'],
    'src/SSOLogin.vue': ['sign-in'],
    'src/Authentication/Authenticator.php': ['sign-in'],
    'src/SignIn.vue': ['sign-in'],
    'src/sign_in.py': ['sign-in'],
    'src/sign-in.ts': ['sign-in'],
    'src/signin.ts': ['sign-in'],
    'src/log-in.ts': ['sign-in'],
    'src/LogIn.vue': ['sign-in'],
    'src/authz.ts': ['access'],
    'src/authorizers/post.ts': ['access'],
    'src/Authorization.php': ['access'],
    'src/authorisation.ts': ['access'],
    'app/Policies/PostPolicy.php': ['access'],
    'src/AdminRoles.ts': ['access'],
    'src/permissions/index.ts': ['access'],
    'src/billing.ts': ['money'],
    'src/Invoicing.php': ['money'],
    'src/payments/stripe.ts': ['money'],
    'app/checkout/page.tsx': ['money'],
    'app/checkouts/page.tsx': ['money'],
    'src/auth/billing.ts': ['sign-in', 'money'],
  })) assert.deepEqual(hits(file), subjects, file);
  for (const file of [
    'src/author.ts', 'src/authors/list.ts', 'src/Authority.php', 'components/BlogIndex.tsx', 'src/catalog.ts', 'src/rolex.ts',
    'src/policyholder.ts', 'src/payroll.ts', 'src/designIn.ts', 'src/logo.ts', 'src/authorship.ts', 'src/assessions.ts',
    // `log-in` is two words of one name: two folders do not make it.
    'log/in-memory.ts', 'src/README.ts',
  ]) assert.deepEqual(hits(file), [], file);
  // The two words of an entry stand next to each other in one name.
  assert.deepEqual(hits('src/log-in-memory.ts'), ['sign-in']);
  assert.deepEqual(hits('src/sign/x/in.ts'), []);
});

test('every path word hits its own subject, also in the written forms of a name', () => {
  for (const [subject, entries] of Object.entries(TRIGGERS.path_words)) {
    for (const entry of entries) assert.ok(pathSubjects(`src/${entry}.ts`).includes(subject), `${subject}: ${entry}`);
    assert.equal(new Set(entries).size, entries.length, `${subject} holds a word twice`);
  }
  for (const [name, subject] of Object.entries({
    '2FA': 'sign-in', twoFactor: 'sign-in', SignUp: 'sign-in', WebAuthn: 'sign-in', PassKey: 'sign-in', OpenID: 'sign-in', APIKey: 'sign-in',
    PayPal: 'money', LemonSqueezy: 'money',
  })) assert.deepEqual(pathSubjects(`src/${name}.ts`), [subject], name);
  // A folder of design tokens is not a sign-in.
  assert.deepEqual(pathSubjects('src/tokens/colors.ts'), []);
});

test('the words of a harmless phrase count for nothing, and the other words of the path still count', () => {
  assert.ok(TRIGGERS.harmless_phrases.length > 0);
  for (const phrase of TRIGGERS.harmless_phrases) assert.deepEqual(pathSubjects(`src/${phrase}.ts`), [], phrase);
  for (const [file, subjects] of Object.entries({
    'app/Http/Controllers/PrivacyPolicyController.php': [],
    'resources/js/pages/privacy-policy.tsx': [],
    'src/utils/typeGuards.ts': [],
    'app/Policies/PrivacyPolicy.php': ['access'],
    'src/auth/privacy-policy.tsx': ['sign-in'],
    'src/PrivacyPolicyRoles.ts': ['access'],
    'src/privacy-policy-and-cookie-policy.ts': [],
    // A class of this name holds the refund rules.
    'src/Order/RefundPolicy.php': ['access', 'money'],
    // The written form GraphQLSubscription splits into graph, ql and subscription.
    'src/GraphQLSubscription.ts': [],
    'src/resolvers/GraphQLSubscriptions.ts': [],
    // The words around a phrase do not become neighbours.
    'src/sign-privacy-policy-in.ts': [],
    'src/webhook-subscription.ts': ['money'],
  })) assert.deepEqual(pathSubjects(file), subjects, file);
});

test('a route gate that a framework fixes by file name counts by the end of its path', () => {
  for (const file of [
    'middleware.ts', 'middleware.js', 'proxy.ts', 'proxy.js', 'src/middleware.ts', 'src/proxy.js', 'apps/web/src/middleware.ts',
    'routes/channels.php', 'backend/routes/channels.php',
  ]) assert.deepEqual(pathSubjects(file), ['access'], file);
  for (const file of [
    'server/middleware/redirects.ts', 'src/myproxy.ts', 'src/proxy.ts.bak', 'src/channels.php', 'myroutes/channels.php',
  ]) assert.deepEqual(pathSubjects(file), [], file);
});

// These are the measured numbers of the two labelled lists, as found/total. A change of the trigger list changes them, so update
// them in the same pull request and say there what moved. Do not tune the trigger list on the held-out file.
test('the measured numbers of the labelled paths: a change of the list changes them, so update them and say what moved, and do not tune on the held-out file', () => {
  const pinned = {
    'two-run-paths.json': {
      laravel: { risky: '9/10', harmless: '1/10' },
      nestjs: { risky: '9/10', harmless: '2/10' },
      nextjs: { risky: '9/10', harmless: '3/10' },
      node: { risky: '5/10', harmless: '2/10' },
      nuxt: { risky: '7/10', harmless: '2/10' },
      php: { risky: '8/10', harmless: '0/10' },
      symfony: { risky: '9/10', harmless: '2/10' },
      vue: { risky: '7/10', harmless: '3/10' },
    },
    'two-run-paths.held-out.json': {
      laravel: { risky: '3/5', harmless: '1/5' },
      nestjs: { risky: '3/5', harmless: '1/5' },
      nextjs: { risky: '5/5', harmless: '0/5' },
      node: { risky: '3/5', harmless: '0/5' },
      nuxt: { risky: '4/5', harmless: '0/5' },
      php: { risky: '3/5', harmless: '2/5' },
      symfony: { risky: '3/5', harmless: '0/5' },
      vue: { risky: '3/5', harmless: '0/5' },
    },
  };
  const totals = { risky: 0, harmless: 0 };
  for (const [name, table] of Object.entries(pinned)) {
    const counts = {};
    for (const entry of JSON.parse(readFileSync(path.join(here, 'fixtures', name), 'utf8'))) {
      const { stack, label, subject, kind, source } = entry;
      const at = `${name}: ${entry.path}`;
      assert.ok(Object.hasOwn(table, stack), at);
      assert.ok(label === 'risky' || label === 'harmless', at);
      assert.ok(label === 'risky' ? TRIGGERS.subjects.includes(subject) : kind === 'near-miss' || kind === 'ordinary', at);
      assert.ok(typeof entry.path === 'string' && entry.path !== '', at);
      assert.ok(typeof source === 'string' && source !== '', at);
      totals[label] += 1;
      const count = ((counts[stack] ??= { risky: [0, 0], harmless: [0, 0] }))[label];
      count[0] += countsFile(entry.path) && pathSubjects(entry.path).length > 0 ? 1 : 0;
      count[1] += 1;
    }
    const measured = Object.fromEntries(Object.entries(counts).map(([stack, { risky, harmless }]) => [stack, { risky: risky.join('/'), harmless: harmless.join('/') }]));
    assert.deepEqual(measured, table, name);
  }
  assert.ok(totals.risky >= 60 && totals.harmless >= 60, JSON.stringify(totals));
});

test('style files, documentation, images, fonts, lockfiles and what no audit reads never count, also with a name on the list', () => {
  for (const file of [
    'docs/authentication.md', 'login/login.module.css', 'src/auth/logo.svg', 'src/auth/Login.SCSS', 'fonts/auth.woff2', 'src/billing.less',
    'README.rst', 'docs/payments.adoc', 'docs/policy.txt', 'img/login.PNG', 'composer.lock', 'web/pnpm-lock.yaml', 'yarn.lock',
    'vendor/laravel/auth/Guard.php', 'node_modules/auth/index.js', '.next/server/auth.js', 'web/node_modules/x/login.js', '.claude/worktrees/x/auth.ts',
  ]) assert.equal(countsFile(file), false, file);
  for (const file of ['src/auth/guard.ts', 'app/Policies/PostPolicy.php', 'src/billing.js', 'Dockerfile']) assert.equal(countsFile(file), true, file);
  assert.ok(NEVER_AUDITED.test('vendor/x.php'));
});

test('every API pattern matches its own example, says which pattern it was, and leaves harmless lines alone', () => {
  for (const [subject, patterns] of Object.entries(TRIGGERS.content_patterns)) {
    for (const { name, example } of patterns) {
      assert.ok(contentHits(example).some((hit) => hit.subject === subject && hit.name === name), `${subject}: ${name}`);
    }
  }
  // One line for each branch of the patterns that an example alone does not reach.
  for (const [subject, branches] of Object.entries({
    'sign-in': [
      'if (password_verify($password, $hash)) {', '$hash = password_hash($password, PASSWORD_DEFAULT);', 'session_start();', 'session_regenerate_id(true);', "$_SESSION['user'] = $id;",
      'Password::sendResetLink($data);', '$status = Password::reset($data, $callback);', "Socialite::driver('github')->user();", "$user->createToken('api');",
      'const { payload } = await jose.jwtVerify(jwt, secret);', 'await new SignJWT(claims).sign(secret);', 'await new jose.SignJWT(claims).sign(secret);',
      'this.jwtService.sign(payload);', 'await this.jwtService.signAsync(payload);', 'this.jwtService.verify(token);', 'await this.jwtService.verifyAsync(token);',
      'await verifyAuthenticationResponse({ response });', 'await verifyRegistrationResponse({ response });', 'export const auth = betterAuth({});',
      'export default clerkMiddleware();', 'await supabase.auth.signInWithPassword(credentials);',
    ],
    access: [
      '@UseGuards(RolesGuard)', "  @Roles(['admin'])", 'export class AuthGuard implements CanActivate {', "Broadcast::channel('orders.{id}', $callback);", 'router.beforeEach((to) => {',
    ],
    money: [
      '$this->stripe->paymentIntents->create([]);', "$gateway = new Braintree\\Gateway(['environment' => 'sandbox']);", 'Mollie::send(new CreatePaymentRequest($data));',
      '$stripe->refunds->create([]);', "$client = new \\Stripe\\StripeClient($key);", 'use Stripe\\Webhook;',
      'const mollie = createMollieClient({ apiKey });', 'Mollie::api()->payments->create($data);', 'const gateway = new braintree.BraintreeGateway({});', 'paypal.Buttons().render(el);',
      'await stripe.prices.create(p);', 'await stripe.coupons.create(c);', 'await stripe.billingPortal.sessions.create(s);', 'await stripe.subscriptionItems.create(i);',
    ],
  })) for (const line of branches) assert.ok(contentHits(line).some((hit) => hit.subject === subject), `${subject}: ${line}`);
  for (const line of [
    "'password' => Password::min(8),", 'if (password_needs_rehash($hash, PASSWORD_DEFAULT)) {', 'my_session_started();', '$tokens = $lexer->createTokenizer();',
    'const s = new SignJWTBuilder();', 'this.jwtService.signature;', 'const u = supabase.authors;', 'export class X implements CanActivateChild {', '@RolesDoc()',
    "Broadcast::event($order);", 'router.beforeResolveAll(x);', '$stripes->count();', 'use App\\Support\\Stripes\\Pattern;', "$table->string('stripe_id');",
    'const p = stripe.pricesList;', 'paypal.Messages().render(el);',
    '$this->stripes->count();', 'Mollie::sender($data);', 'use Braintree\\GatewayTimeout;',
    '$author = $post->author;', 'const design = designIn(x);', 'function assignIn(a) { return a; }', 'class Author extends Model {}',
    'const total = items.reduce((a, b) => a + b, 0);', "$this->format('Y-m-d');", '// sign in with your account', 'echo "Auth: none";',
    'const status = stripped.length;', 'let gate = 1; gate.open();', 'foo->charged(3);', "return view('home');", 'import { signInButton } from "./ui";',
    'const roles = 3;', 'const Authx = 1;', 'const logIn = true;', "const author = 'author';", "config('auth.defaults.guard');", "import auth from './auth';",
    'const ROLEX = 1;', 'const requiresAuthor = 1;', 'await authenticate();',
  ]) assert.deepEqual(contentHits(line), [], line);
});

test('no API pattern is slow on a line that the change chose', () => {
  const hostile = [
    'a'.repeat(60_000), ' '.repeat(60_000), `${' '.repeat(60_000)}x`, 'signIn'.repeat(10_000), 'Auth:'.repeat(12_000), '->'.repeat(30_000),
    "->can('".repeat(8_000), 'new '.repeat(15_000), '@'.repeat(60_000), `middleware:${' \t'.repeat(30_000)}x`, `#[IsGranted${'\\'.repeat(60_000)}`, '\\b'.repeat(30_000),
    '"auth'.repeat(20_000), 'ROLE_'.repeat(12_000), `await${' '.repeat(60_000)}x`, `middleware:[${' '.repeat(60_000)}x`, `middleware:${'[ '.repeat(30_000)}x`, `${'stripe.'.repeat(8_000)}x`, `extends ${'V'.repeat(60_000)}`, `'can:${'a'.repeat(60_000)}`,
    ...['password_', 'session_', '$_SESSION', 'Password::', 'new jose.', 'jwtService.', 'verify', '@UseGuards', '@Roles', 'implements ', 'implements\t', '$stripe-', 'Stripe', 'Mollie::', 'paypal.', 'router.', 'supabase.', '$this->', '$this->stripe-', 'Braintree\\'].flatMap((start) => [
      start.repeat(8_000), `${start}${' '.repeat(60_000)}x`,
    ]),
  ];
  for (const { pattern } of Object.values(TRIGGERS.content_patterns).flat()) {
    const regex = new RegExp(pattern);
    for (const line of hostile) {
      const time = () => {
        const started = process.hrtime.bigint();
        regex.test(line);
        return Number(process.hrtime.bigint() - started) / 1e6;
      };
      let ms = time();
      if (ms >= 200) ms = Math.min(ms, time(), time());
      assert.ok(ms < 200, `${pattern} on ${line.slice(0, 20)}: ${ms.toFixed(1)} ms`);
    }
  }
});

// ---- the decision --------------------------------------------------------------------------

test('a change under an auth path is two runs, and says why', () => {
  const repo = repoWith({ 'src/app.ts': lines(5), 'src/auth/guard.ts': lines(5) });
  commit(repo.dir, { 'src/auth/guard.ts': lines(7), 'src/app.ts': lines(6) });
  const got = decide(repo);
  assert.equal(got.status, 0, got.stderr);
  assert.equal(got.runs, '2');
  assert.match(got.why, /sign-in/);
  assert.ok(got.why.includes('`src/auth/guard.ts`'), got.why);
  assert.ok(!got.why.includes('src/app.ts'));
  assert.match(got.ready, /^--runs 2 --runs-why '.+'$/);
});

test('a change to styles and documentation is one run, also under names on the list', () => {
  const repo = repoWith({ 'src/app.ts': lines(5) });
  commit(repo.dir, { 'src/login/login.module.css': '.a { color: red; }\n', 'docs/authentication.md': '# Auth\nGate::allows() and new Stripe(\n', 'src/app.ts': lines(6), 'pnpm-lock.yaml': 'auth: 1\n' });
  const got = decide(repo);
  assert.equal(got.runs, '1');
  assert.match(got.why, /sign-in, access or money/);
  assert.match(got.ready, /^--runs 1 --runs-why '.+'$/);
});

test('--runs sets the number both ways and the reason says what the list would have asked for', () => {
  const auth = repoWith({ 'src/auth/guard.ts': lines(5) });
  commit(auth.dir, { 'src/auth/guard.ts': lines(6) });
  const one = decide(auth, ['--runs', '1']);
  assert.equal(one.runs, '1');
  assert.match(one.why, /--runs 1/);
  assert.match(one.why, /the list would have asked for 2/);
  assert.match(one.why, /sign-in/);
  assert.equal(decide(auth, ['--runs', '2']).runs, '2');
  const plain = repoWith({ 'src/app.ts': lines(5) });
  commit(plain.dir, { 'src/app.ts': lines(6) });
  const two = decide(plain, ['--runs', '2']);
  assert.equal(two.runs, '2');
  assert.match(two.why, /--runs 2/);
  assert.match(two.why, /the list would have asked for 1/);
});

test('an API call in a changed line counts, added or removed, and the reason names the pattern and not the line', () => {
  const repo = repoWith({ 'src/pay.ts': `${lines(3)}x\n`, 'src/http.php': `${lines(3)}$this->authorize('update', $post);\n`, 'src/other.ts': lines(3) });
  commit(repo.dir, { 'src/pay.ts': `${lines(3)}const s = new Stripe('sk_live_SECRET123');\n` });
  const added = decide(repo);
  assert.equal(added.runs, '2');
  assert.match(added.why, /money/);
  assert.ok(added.why.includes('`src/pay.ts`') && added.why.includes('Stripe client'), added.why);
  assert.doesNotMatch(added.stdout, /SECRET123|sk_live/);
  // Removing the call touches access as much as adding one.
  commit(repo.dir, { 'src/http.php': lines(3) });
  const removed = decide({ dir: repo.dir, base: gitIn(repo.dir, ['rev-parse', 'HEAD~1']) });
  assert.equal(removed.runs, '2');
  assert.ok(removed.why.includes('`src/http.php`') && removed.why.includes('Laravel authorize call'), removed.why);
  // A line that the change did not touch counts for nothing.
  commit(repo.dir, { 'src/other.ts': lines(4) });
  assert.equal(decide({ dir: repo.dir, base: gitIn(repo.dir, ['rev-parse', 'HEAD~1']) }).runs, '1');
});

test('a deleted file and the old name of a renamed file count, by path and by content', () => {
  const repo = repoWith({ 'src/auth/guard.ts': lines(4), 'src/util/a.ts': lines(4), 'src/old/b.ts': lines(4), 'src/lib/gate.php': `${lines(4)}Gate::define('x', $f);\n`, 'src/c.ts': lines(4) });
  const at = (n) => ({ dir: repo.dir, base: n });
  commit(repo.dir, {}, { remove: ['src/auth/guard.ts'] });
  const deleted = decide(repo);
  assert.equal(deleted.runs, '2');
  assert.ok(deleted.why.includes('`src/auth/guard.ts`'), deleted.why);
  const before = gitIn(repo.dir, ['rev-parse', 'HEAD']);
  commit(repo.dir, {}, { move: [['src/util/a.ts', 'src/session/a.ts']] });
  assert.equal(decide(at(before)).runs, '2', 'the new name is on the list');
  const second = gitIn(repo.dir, ['rev-parse', 'HEAD']);
  commit(repo.dir, {}, { remove: ['src/lib/gate.php'] });
  const byContent = decide(at(second));
  assert.equal(byContent.runs, '2');
  assert.ok(byContent.why.includes('Laravel Gate facade'), byContent.why);
  const third = gitIn(repo.dir, ['rev-parse', 'HEAD']);
  commit(repo.dir, {}, { move: [['src/session/a.ts', 'src/util/a.ts']] });
  const oldName = decide(at(third));
  assert.equal(oldName.runs, '2', 'the old name is on the list');
  assert.ok(oldName.why.includes('`src/session/a.ts`'), oldName.why);
  const fourth = gitIn(repo.dir, ['rev-parse', 'HEAD']);
  commit(repo.dir, {}, { move: [['src/c.ts', 'src/d.ts']] });
  assert.equal(decide(at(fourth)).runs, '1');
});

test('--worktree counts an untracked file and a change that is not committed, and reads no file through a symbolic link', () => {
  const repo = repoWith({ 'src/app.ts': lines(3) });
  assert.equal(decide(repo, [], ['--worktree']).runs, '1');
  put(repo.dir, { 'src/auth/new.ts': lines(2) });
  const untracked = decide(repo, [], ['--worktree']);
  assert.equal(untracked.runs, '2');
  assert.ok(untracked.why.includes('`src/auth/new.ts`'), untracked.why);
  rmSync(path.join(repo.dir, 'src/auth'), { recursive: true });
  put(repo.dir, { 'src/app.ts': `${lines(3)}Auth::check();\n` });
  assert.ok(decide(repo, [], ['--worktree']).why.includes('Laravel Auth facade'));
  // A link to a file outside the repository: its target is not the change.
  gitIn(repo.dir, ['checkout', '-q', '--', 'src/app.ts']);
  const outside = path.join(scratch, `outside-${counter++}.ts`);
  writeFileSync(outside, 'Gate::define();\n');
  symlinkSync(outside, path.join(repo.dir, 'src/link.ts'));
  assert.equal(decide(repo, [], ['--worktree']).runs, '1');
});

test('a file name with a quote and a control character reaches findings.mjs through the shell in one piece, and the reason holds no line', () => {
  const name = "src/auth/it's\u0001.ts";
  const repo = repoWith({ 'src/app.ts': lines(3) });
  commit(repo.dir, { [name]: "const s = new Stripe('sk_live_SECRET123');\n" });
  const got = decide(repo);
  assert.equal(got.runs, '2');
  assert.equal(got.stdout.trimEnd().split('\n').length, 3, 'three lines, none broken by the name');
  assert.ok(got.why.includes('\\u0001'), got.why);
  assert.doesNotMatch(got.stdout, /SECRET123|\u0001/);
  // A real shell reads the ready line back into the two arguments.
  const words = spawnSync('sh', ['-c', `printf '%s\\n' ${got.ready}`], { encoding: 'utf8' });
  assert.equal(words.status, 0, words.stderr);
  const [runsFlag, count, whyFlag, why] = words.stdout.split('\n');
  assert.deepEqual([runsFlag, count, whyFlag], ['--runs', '2', '--runs-why']);
  assert.equal(why, got.why);
  assert.ok(why.includes("it's"), why);
});

test('the reason names at most three files and counts the rest', () => {
  const repo = repoWith({ 'src/app.ts': lines(3) });
  commit(repo.dir, Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((x) => [`src/auth/${x}.ts`, lines(2)])));
  const got = decide(repo);
  assert.equal([...got.why.matchAll(/`src\/auth\/[a-e]\.ts`/g)].length, 3, got.why);
  assert.match(got.why, /and 2 more files/);
});

test('a file too large to read still counts by its path, its content is not checked, and the reason says so', () => {
  const big = `${'x'.repeat(200)}\nGate::define();\n`;
  const repo = repoWith({ 'src/auth/big.ts': 'small\n', 'src/plain.ts': 'small\n', 'src/old.ts': big });
  commit(repo.dir, { 'src/auth/big.ts': big, 'src/plain.ts': big, 'src/old.ts': 'small\n' });
  const run = (extra) => {
    const out = [];
    const log = console.log;
    console.log = (text) => out.push(text);
    try {
      return { status: main(['--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', ...extra], 100), text: out.join('\n') };
    } finally {
      console.log = log;
    }
  };
  const got = run([]);
  assert.equal(got.status, 0);
  assert.match(got.text, /^Runs: 2$/m);
  assert.match(got.text, /too large to read/);
  assert.ok(got.text.includes('`src/plain.ts`') && got.text.includes('`src/old.ts`'), got.text);
  assert.doesNotMatch(got.text, /Gate/);
  // Without the path to count, nothing else does: the contents were never read.
  const plain = repoWith({ 'src/plain.ts': 'small\n' });
  commit(plain.dir, { 'src/plain.ts': big });
  const out = [];
  const log = console.log;
  console.log = (text) => out.push(text);
  try {
    assert.equal(main(['--repo', plain.dir, '--base', plain.base, '--head', 'HEAD'], 100), 0);
  } finally {
    console.log = log;
  }
  assert.match(out.join('\n'), /^Runs: 1$/m);
  assert.match(out.join('\n'), /too large to read/);
});

test('bad input exits 2', () => {
  const repo = repoWith({ 'src/app.ts': lines(3) });
  for (const args of [
    ['--repo', repo.dir], ['--repo', repo.dir, '--base', repo.base], ['--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', '--worktree'],
    ['--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', '--runs', '3'], ['--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', '--runs'],
    ['--repo', repo.dir, '--base', 'nope', '--head', 'HEAD'], ['--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', '--bogus'],
    ['--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', '--runs', '1', '--runs', '2'],
  ]) {
    const r = spawnSync('node', [runsScript, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 2, args.join(' '));
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /^runs\.mjs: /);
  }
});

// ---- end to end ----------------------------------------------------------------------------

const refsOf = (...skills) => skills.flatMap((skill) => ['--references', path.join(kanon, skill, 'references')]);
const LARAVEL = { framework: 'laravel', references: refsOf('core-kanon', 'php-kanon', 'laravel-kanon') };
const NEST = { framework: 'nestjs', references: refsOf('core-kanon', 'typescript-kanon', 'node-kanon', 'nestjs-kanon') };

// Runs runs.mjs, lets a shell read its ready line, and gives that to findings.mjs with the auditor file of each run.
const endToEnd = (repo, runsArgs, inputs, families = 'orchestration-di', { framework, references } = LARAVEL) => {
  const got = decide(repo, runsArgs);
  assert.equal(got.status, 0, got.stderr);
  const dir = path.join(scratch, `e2e-${counter++}`);
  mkdirSync(dir);
  const files = inputs.map((text, i) => {
    const file = path.join(dir, `auditor-${i + 1}.jsonl`);
    writeFileSync(file, text);
    return file;
  });
  const command = [
    'node', quote(findingsScript), '--framework', framework, ...references.map(quote), '--families', families, '--base', quote(repo.base), '--head', 'HEAD', '--repo', quote(repo.dir),
    ...files.flatMap((file) => ['--input', quote(file)]), got.ready, '--out-json', quote(path.join(dir, 'findings.json')), '--out-report', quote(path.join(dir, 'report.md')),
  ].join(' ');
  const done = spawnSync('sh', ['-c', command], { encoding: 'utf8' });
  return { got, done, report: existsSync(path.join(dir, 'report.md')) ? readFileSync(path.join(dir, 'report.md'), 'utf8') : null, json: existsSync(path.join(dir, 'findings.json')) ? JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8')) : null };
};
const orch = (line) => `${JSON.stringify({ auditor: ['orchestration-di'] })}\n${JSON.stringify({ id: 'ORCH-008', file: 'app/Auth/LoginController.php', line, why: 'w', fix: 'f' })}\n`;
const authRepo = () => {
  const repo = repoWith({ 'app/Auth/LoginController.php': lines(40, '//') });
  commit(repo.dir, { 'app/Auth/LoginController.php': lines(41, '//') });
  return repo;
};

test('end to end: a change under an auth path starts two runs and the report says two runs and why', () => {
  const repo = authRepo();
  const { done, report, json } = endToEnd(repo, [], [orch(10), orch(11)]);
  assert.equal(done.status, 0, done.stderr);
  assert.match(report, /^Runs: 2\. Why: .*sign-in.*app\/Auth\/LoginController\.php/m);
  assert.equal(json.run.runs, 2);
  assert.match(json.run.runs_why, /sign-in/);
  assert.deepEqual(json.findings.map((f) => f.runs), [[1, 2]]);
});

test('end to end: a change to styles and documentation is one run and the report says one run', () => {
  const repo = repoWith({ 'src/a.css': 'a {}\n', 'README.md': 'x\n' });
  commit(repo.dir, { 'src/a.css': 'a { color: red; }\n', 'README.md': 'Auth, login, payment\n' });
  const { done, report, json } = endToEnd(repo, [], [orch(10)]);
  assert.equal(done.status, 0, done.stderr);
  assert.match(report, /^Runs: 1\. Why: .+$/m);
  assert.doesNotMatch(report, /reported by both runs/);
  assert.equal(json.run.runs, 1);
  assert.ok(json.findings.every((f) => f.runs === undefined));
});

test('end to end: --runs 1 on an auth path is one run and the report names the argument', () => {
  const { done, report } = endToEnd(authRepo(), ['--runs', '1'], [orch(10)]);
  assert.equal(done.status, 0, done.stderr);
  assert.match(report, /^Runs: 1\. Why: .*--runs 1.*the list would have asked for 2/m);
});

// ---- an incomplete audit says so in the verdict --------------------------------------------

const TWO = 'orchestration-di,testing';
const auditor = (family) => `${JSON.stringify({ auditor: [family] })}\n`;
const clean = (family) => auditor(family) + `${JSON.stringify({ clean: true, family })}\n`;
const bothClean = clean('orchestration-di') + clean('testing');
const verdictOf = (inputs, families = TWO, stack = LARAVEL) => {
  const { done, report } = endToEnd(authRepo(), [], inputs, families, stack);
  assert.equal(done.status, 0, done.stderr);
  return report.split('\n').find((l) => l.startsWith('**Verdict:**'));
};

test('a second run that sent nothing makes the verdict say the audit is incomplete', () => {
  assert.equal(verdictOf([bothClean, '']), '**Verdict:** audit incomplete, run 2 gave no answer: no findings');
});

test('one family without an answer in one run is named with its run in the verdict', () => {
  const partly = clean('orchestration-di') + auditor('testing');
  assert.equal(verdictOf([bothClean, partly]), '**Verdict:** audit incomplete, run 2 gave no answer for testing: no findings');
  assert.equal(verdictOf([partly, bothClean]), '**Verdict:** audit incomplete, run 1 gave no answer for testing: no findings');
});

test('an incomplete audit with a finding says incomplete first and keeps the count', () => {
  const found = orch(10) + clean('testing');
  assert.equal(verdictOf([found, orch(10) + auditor('testing')]), '**Verdict:** audit incomplete, run 2 gave no answer for testing: 1 finding (1 high / 0 med / 0 low)');
});

test('gaps in both runs on different families are both in the verdict', () => {
  assert.equal(
    verdictOf([auditor('orchestration-di') + clean('testing'), clean('orchestration-di') + auditor('testing')]),
    '**Verdict:** audit incomplete, run 1 gave no answer for orchestration-di and run 2 gave no answer for testing: no findings',
  );
});

test('a NestJS family without an answer is named in the verdict, silent in one run or in both', () => {
  const families = ['core', 'node-http', 'nestjs-http'];
  const all = families.map(clean).join('');
  const partly = clean('core') + clean('node-http') + auditor('nestjs-http');
  const verdict = (inputs) => verdictOf(inputs, families.join(','), NEST);
  assert.equal(verdict([all, partly]), '**Verdict:** audit incomplete, run 2 gave no answer for nestjs-http: no findings');
  assert.equal(verdict([partly, all]), '**Verdict:** audit incomplete, run 1 gave no answer for nestjs-http: no findings');
  assert.equal(verdict([all, '']), '**Verdict:** audit incomplete, run 2 gave no answer: no findings');
  assert.equal(verdict([partly, partly]), '**Verdict:** canon-compliant, but 1 family got no answer (nestjs-http), so this does not cover its rules');
  assert.equal(verdict([all, all]), '**Verdict:** canon-compliant');
});

test('two complete and clean runs stay canon-compliant', () => {
  assert.equal(verdictOf([bothClean, bothClean]), '**Verdict:** canon-compliant');
});

// ---- the second run sees nothing of the first ----------------------------------------------

test('the prompts of the Node plan are the same bytes when a findings file with a sentinel text exists', () => {
  const repo = repoWith({ 'package.json': JSON.stringify({ name: 'api', type: 'module', scripts: { start: 'node src/main.ts' } }), 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': lines(4) });
  const plan = (name) => {
    const out = path.join(scratch, name);
    const r = spawnSync('node', [path.join(here, 'node-packages.mjs'), '--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', '--out', out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return out;
  };
  const first = plan(`plan-${counter++}`);
  const sentinel = 'SENTINEL-FINDING-TEXT-5f3a';
  writeFileSync(path.join(scratch, 'findings.json'), JSON.stringify({ findings: [{ why: sentinel }] }));
  writeFileSync(path.join(first, 'findings.json'), sentinel);
  const second = plan(`plan-${counter++}`);
  const prompts = readdirSync(path.join(first, 'prompts'));
  assert.ok(prompts.length > 1);
  assert.deepEqual(readdirSync(path.join(second, 'prompts')), prompts);
  for (const name of prompts) {
    const text = readFileSync(path.join(second, 'prompts', name));
    assert.ok(text.equals(readFileSync(path.join(first, 'prompts', name))), name);
    assert.ok(!text.includes(sentinel), name);
  }
});

test('SKILL.md and fan-out.md tell the orchestrator to decide once, spawn both runs alike and tell no auditor about the other run', () => {
  const skill = readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
  const fanOut = readFileSync(path.join(skillDir, 'references', 'fan-out.md'), 'utf8');
  const flat = (text) => text.replace(/\s+/g, ' ');
  const step4 = flat(skill.split('\n### 4. Fan out\n')[1].split('\n### 5. Synthesize\n')[0]).trim();
  const step5 = flat(skill.split('\n### 5. Synthesize\n')[1].split('\n## A trial of candidate rules\n')[0]);
  const step3 = flat(skill.split('\n### 3. ')[1].split('\n### 4. Fan out\n')[0]);
  assert.match(step3, /`--runs 1\|2`/);
  assert.match(step4, /^Decide the number of runs first: run `runs\.mjs` once for the whole change, before any auditor is spawned/);
  assert.match(step4, /A run is one full fan-out: every auditor of the framework spawned once/);
  assert.match(step4, /not a "framework run"/);
  assert.match(step4, /The second run has the same plan, the same commits, the same contract and the same prompts/);
  assert.ok(step4.includes('`<scratch>/prompts/<auditor>.md`'));
  assert.match(step4, /needed only when there are two runs/);
  assert.match(step4, /both runs get the same file with the same short call text/);
  assert.match(step4, /Spawn both runs in one message, or the second directly after the first without reading an answer/);
  assert.match(step4, /Never tell an auditor that there is another run or what it found, also in a re-prompt/);
  assert.match(step4, /Trial auditors are spawned once/);
  assert.match(step4, /When it exits 1, or 2 for a reason other than a partial clone .* without a `--runs` of the user, do one run with `--runs 1 --runs-why 'the check of the number of runs failed, so the audit ran once'`/);
  assert.match(step4, /with one, do that number of runs with `--runs <n> --runs-why 'the argument --runs <n> set the number of runs; the check of the list failed'`/);
  assert.match(step4, /number that the user gave with `--runs` stands/);
  assert.match(step4, /In both cases tell the user the message/);
  assert.match(step4, /With two runs, build each prompt once: for a stack without a plan script .* write it to `<scratch>\/prompts\/<auditor>\.md` before anyone is spawned/);
  assert.match(step5, /an auditor file and a `shown-lines\.mjs` call for each run/);
  assert.match(step5, /`--cost <tokens\|unknown>,<seconds\|unknown>`/);
  assert.match(step5, /never a guess/);
  assert.match(step5, /When one of the two runs cannot finish, for example at a usage limit, keep the arguments that `runs\.mjs` printed and still give both `--input` files\. Each file holds the lines that came, with the `\{"auditor": \.\.\.\}` line of every auditor of that run, also of one that sent nothing\. A file is empty only when nothing came at all\. The verdict line then says that the audit is incomplete and which run gave no answer\. Tell the user\./);
  const step1 = flat(skill.split('\n### 1. ')[1].split('\n### 2. ')[0]);
  assert.match(step1, /with an empty input file and `--families none`\..* Skip step 4, and pass `--runs 1 --runs-why 'nothing was in scope, so no auditor ran'` to `findings\.mjs` in step 5: with nothing in scope there is one run, with a reason that says so/);
  assert.match(flat(fanOut), /Write every auditor's JSON lines of a run to one file/);
  assert.ok(!skill.includes('Auditors are spawned once per run.'));
  assert.match(skill, /A run is one full fan-out/);
  assert.match(flat(fanOut), /The second run is for the PR audit only: `kanon-codebase-audit` reads this file too and spawns its auditors once/);
  assert.doesNotMatch(fanOut, /once per audit run/);
});

test('the access, sign-in and route lines that a change most often touches are on the list', () => {
  for (const line of [
    "Route::middleware('auth')->group(function () {", "->middleware(['auth', 'verified'])", "Route::middleware('auth:sanctum')", '- { path: ^/admin, roles: ROLE_ADMIN }',
    'const session = await auth();', "definePageMeta({ middleware: ['auth'] });", "definePageMeta({ middleware: 'auth' });", 'meta: { requiresAuth: true },',
  ]) assert.ok(contentHits(line).length > 0, line);
});
