import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { proposal } from './database-signals.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

// No background git maintenance in the test repositories, see tests/gitconfig.
process.env.GIT_CONFIG_GLOBAL = path.join(here, '..', '..', '..', 'tests', 'gitconfig');
process.env.GIT_CONFIG_SYSTEM = '/dev/null';

// What a proposal says is checked with both engines counted as installed, unless a test says otherwise.
const of = (files, framework = 'node', available = () => true) => proposal({ framework, files: new Map(Object.entries(files)), available });
const engineOf = (files, framework) => of(files, framework)?.match(/add "database: (\w+)"/)?.[1] ?? null;
const compose = (image) => ({ 'compose.yaml': `services:\n  db:\n    image: ${image}\n` });
const pkg = (dependencies, extra = {}) => JSON.stringify({ dependencies, ...extra });
const HEAD = 'Database not declared in the .ai/kanon.yml that this audit reads.';

test('database signals: an image names its engine, in every spelling', () => {
  const images = {
    mysql: ['mysql', 'mysql:8.4', '"mysql/mysql-server:8.0"', "'docker.io/library/mysql:9.7'", 'public.ecr.aws/docker/library/mysql:8.4', 'docker.io/mysql@sha256:0f', 'mysql:${MYSQL_VERSION:-8.4} # pinned', 'registry.example.com:5000/mysql:8'],
    postgresql: ['postgres:17', 'postgis/postgis:17-3.5', 'pgvector/pgvector:pg17', '"docker.io/library/postgres:18@sha256:0f"', 'public.ecr.aws/docker/library/postgres', 'library/postgres:17'],
  };
  for (const [engine, list] of Object.entries(images)) for (const image of list) assert.equal(engineOf(compose(image)), engine, image);
});

test('database signals: exporters, tools, comments and service names give nothing', () => {
  for (const image of ['prom/mysqld-exporter', 'prometheuscommunity/postgres-exporter:v1', 'phpmyadmin/mysql-x', 'mysqld-exporter', 'postgres-exporter', 'phpmyadmin', 'ghcr.io/acme/postgres', 'app # was mysql:8']) {
    assert.equal(of(compose(image)), null, image);
  }
  assert.equal(of({ 'compose.yaml': '# image: mysql:8\n  # image: postgres\n', '.env.example': '# DB_CONNECTION=mysql\n# DATABASE_URL=postgres://x\n' }), null);
  assert.equal(of({ 'compose.yaml': 'services:\n  app:\n    depends_on:\n      - mysql\n    links:\n      - postgres:db\n' }), null);
  assert.equal(of({ '.github/workflows/ci.yml': 'steps:\n  - name: postgres\n    run: x\n' }), null);
  assert.equal(of({ 'bitbucket-pipelines.yml': 'pipelines:\n  default:\n    - step:\n        services:\n          - mysql\n' }), null);
  assert.equal(of({ '.gitlab-ci.yml': 'test:\n  services:\n    - redis\n  needs:\n    - mysql\n  tags:\n    - postgres\n' }), null);
});

test('database signals: every CI file, and the GitLab forms of a service', () => {
  for (const name of ['.github/workflows/ci.yml', '.github/workflows/test.yaml', '.gitlab-ci.yml', '.circleci/config.yml', 'bitbucket-pipelines.yml', 'docker-compose.dev.yml', 'apps/api/compose.yml']) {
    assert.equal(engineOf({ [name]: 'x:\n  - image: postgres:17\n' }), 'postgresql', name);
  }
  assert.equal(of({ 'ci/.github/workflows/x.yml.bak': 'image: mysql\n', 'deploy.yml': 'image: mysql\n' }), null);
  for (const text of [
    'services:\n  - postgres:17\n',
    'services:\n- name: postgres:17\n  alias: db\n',
    'test:\n  services:\n    - alias: db\n      name: "postgres:17"\n',
    'test:\n  services: [redis, postgres:17]\n',
    'test:\n  services:\n    - { name: postgres:17, alias: db }\n',
    'test:\r\n  services:\r\n\r\n    - postgres:17 # db\r\n',
  ]) assert.equal(engineOf({ '.gitlab-ci.yml': text }), 'postgresql', text);
});

test('database signals: env files and package.json', () => {
  assert.equal(engineOf({ '.env.example': 'DB_CONNECTION=mysql\r\n' }, 'laravel'), 'mysql');
  assert.equal(engineOf({ '.env.dist': 'export DB_CONNECTION="pgsql" # main\n' }, 'php'), 'postgresql');
  for (const [engine, schemes] of Object.entries({ mysql: ['mysql', 'mysql2', 'pdo-mysql'], postgresql: ['postgres', 'postgresql', 'pgsql', 'pdo-pgsql'] })) {
    for (const scheme of schemes) assert.equal(engineOf({ '.env.example': `DATABASE_URL="${scheme}://u:p@host/db"\n` }), engine, scheme);
  }
  for (const name of ['.env', '.env.test']) {
    assert.equal(engineOf({ [name]: 'DATABASE_URL=mysql://u@h/db\n' }, 'symfony'), 'mysql', name);
    for (const framework of ['laravel', 'php', 'node']) assert.equal(of({ [name]: 'DATABASE_URL=mysql://u@h/db\n' }, framework), null, `${name} ${framework}`);
  }
  assert.equal(engineOf({ 'package.json': pkg({ pg: '^8' }) }), 'postgresql');
  assert.equal(engineOf({ 'package.json': pkg({ postgres: '^3' }) }), 'postgresql');
  assert.equal(engineOf({ 'package.json': '{}', 'packages/db/package.json': pkg({ mysql2: '^3' }) }), 'mysql');
  assert.equal(of({ 'package.json': pkg({}, { devDependencies: { pg: '^8', mysql2: '^3' } }) }), null);
  assert.equal(engineOf({ 'apps/api/package.json': pkg({ mysql2: '3' }), 'apps/web/package.json': pkg({ next: '16', pg: '8' }) }), 'mysql');
  for (const frontend of ['next', 'nuxt']) assert.equal(of({ 'package.json': pkg({ [frontend]: '4', pg: '8' }) }), null, frontend);
  for (const text of ['{', 'null', '{"dependencies":null}', '{"dependencies":"pg"}', '{"dependencies":["pg"]}']) assert.equal(of({ 'package.json': text }), null, text);
  assert.equal(of({ '.env.example': 'DB_CONNECTION=sqlite\nDATABASE_URL=sqlite:///%kernel.project_dir%/var/data.db\n' }), null);
  assert.equal(of({ '.env.example': 'DB_CONNECTION=sqlsrv\nDATABASE_URL=sqlsrv://h/db\n' }), null);
});

test('database signals: the text of each note', () => {
  assert.equal(of(compose('mysql:8')), `${HEAD} Signals point to mysql (\`compose.yaml\`). To audit the database rules add "database: mysql" (and "mode: canon-first" when the file has no mode) to .ai/kanon.yml; this run audits no database rule.`);
  assert.equal(of({ ...compose('mysql'), 'package.json': pkg({ pg: '8' }) }), `${HEAD} Signals point to more than one engine (mysql: \`compose.yaml\`; postgresql: \`package.json\`); the repo cannot tell the engine, and this run audits no database rule.`);
  assert.equal(of(compose('mariadb:11')), `${HEAD} MariaDB found (\`compose.yaml\`); no engine value covers it, so mysql is not proposed, and this run audits no database rule.`);
  const many = Object.fromEntries(['e', 'd', 'c', 'b', 'a'].map((n) => [`${n}/compose.yaml`, 'image: mysql\n']));
  assert.match(of(many), /\(`a\/compose\.yaml`, `b\/compose\.yaml`, `c\/compose\.yaml` and 2 more\)/);
});

test('database signals: MariaDB in each form blocks mysql, and is a second engine next to postgresql', () => {
  const forms = [
    [compose('mariadb'), 'node'],
    ...[
      'bitnami/mariadb:11', 'bitnami/mariadb-galera:11', 'registry.example.com:5000/acme/mariadb-custom', '"${DB_IMAGE:-mariadb:11}"', '${DB_IMAGE:-mariadb}', '${MARIADB_IMAGE}',
      '${REGISTRY:-docker.io}/mariadb:11', '${REGISTRY}/bitnami/mariadb-galera:${TAG:-11}',
    ].map((image) => [compose(image), 'node']),
    ...['${CI_DEPENDENCY_PROXY_GROUP_IMAGE_PREFIX}/mariadb:11', '$PREFIX/bitnami/mariadb-galera:11'].map((image) => [{ '.gitlab-ci.yml': `test:\n  services:\n    - ${image}\n` }, 'php']),
    [{ '.env.example': 'DB_CONNECTION=mariadb\n' }, 'laravel'],
    [{ '.env.example': 'DATABASE_URL=mariadb://u@h/db\n' }, 'php'],
    [{ '.env': 'DATABASE_URL="mysql://u@h/db?serverVersion=10.11.2-MariaDB&charset=utf8mb4"\n' }, 'symfony'],
    [{ '.env.test': 'DATABASE_URL=mysql://u@h/db?charset=utf8&serverVersion=mariadb-10.4.0\n' }, 'symfony'],
    [{ 'config/packages/doctrine.yaml': "doctrine:\n  dbal:\n    server_version: 'mariadb-10.5.8'\n" }, 'symfony'],
  ];
  for (const [files, framework] of forms) {
    const name = Object.keys(files)[0];
    for (const extra of [{}, { 'package.json': pkg({ mysql2: '3' }) }]) {
      const note = of({ ...files, ...extra }, framework);
      assert.match(note, /MariaDB found/, name);
      assert.ok(note.includes(`\`${name}\``) && !note.includes('add "database'), note);
    }
    assert.match(of({ ...files, 'package.json': pkg({ pg: '8' }) }, framework), /more than one engine \(.*postgresql: `package\.json`; mariadb: /, name);
  }
  for (const image of ['mysql:8 # mariadb', '${REGISTRY:-docker.io}/mysql:8', '${DB_IMAGE:-docker.io/mysql}']) assert.equal(engineOf(compose(image)), 'mysql', image);
  for (const image of ['acme/app:mariadb-fix', 'acme/tool:mariadb@sha256:ab', '${A:-acme/tool:1-mariadb}', '${A:-acme/tool:mariadb@sha256:ab}', 'acme/tool:${TAG:-1-mariadb}', 'registry.example.com:5000/tool:mariadb', 'tool:mariadb']) {
    assert.equal(of(compose(image)), null, `a tag is not the name: ${image}`);
  }
  for (const image of ['mariadb:11@sha256:ab', '${DB_IMAGE:-mariadb:11@sha256:ab}', '${DB_IMAGE-mariadb:11}', '${DB_IMAGE:-registry.example.com:5000/mariadb:11}']) assert.match(of(compose(image)), /MariaDB found/, image);
  assert.equal(of({ 'package.json': pkg({}, { devDependencies: { mariadb: '3' } }) }), null);
  assert.equal(engineOf({ '.env.example': 'DATABASE_URL=mysql://u@h/db?serverVersion=8.4 # not MariaDB\n' }), 'mysql');
  assert.equal(of({ 'config/packages/doctrine.yaml': 'server_version: "16" # not mariadb\n# server_version: mariadb-10\n' }), null);
});

test('database signals: the npm driver mariadb speaks to both servers, so only an image next to it names one', () => {
  const driver = { 'packages/db/package.json': pkg({ mariadb: '^3' }) };
  const both = `${HEAD} A driver for both MySQL and MariaDB found (\`packages/db/package.json\`), and no image that the script recognises names the server, so mysql is not proposed, and this run audits no database rule.`;
  for (const extra of [{}, { 'package.json': pkg({ mysql2: '3' }) }, { '.env.example': 'DATABASE_URL=mysql://u@h/db\n' }, compose('bitnami/mysql:8')]) assert.equal(of({ ...driver, ...extra }), both);
  for (const files of [compose('mysql:8'), { '.github/workflows/ci.yml': 'image: mysql/mysql-server:8.0\n' }]) assert.equal(engineOf({ ...driver, ...files }), 'mysql');
  assert.match(of({ ...driver, ...compose('mariadb:11') }), /MariaDB found \(`compose\.yaml`\);/);
  assert.match(of({ ...driver, 'package.json': pkg({ pg: '8' }) }), /more than one engine \(postgresql: `package\.json`; mysql or mariadb: `packages\/db\/package\.json`\)/);
  assert.match(of({ ...compose('mariadb'), 'package.json': pkg({ pg: '8', mariadb: '3' }) }), /more than one engine \(postgresql: `package\.json`; mariadb: `compose\.yaml`\)/);
  assert.match(of({ ...driver, ...compose('mysql'), 'package.json': pkg({ pg: '8' }) }), /more than one engine \(mysql: `compose\.yaml`; postgresql: `package\.json`\)/);
});

test('database signals: the stock Symfony .env proposes postgresql', () => {
  const env = '# DATABASE_URL="mysql://app:!ChangeMe!@127.0.0.1:3306/app?serverVersion=8.0.32&charset=utf8mb4"\n# DATABASE_URL="mysql://app:!ChangeMe!@127.0.0.1:3306/app?serverVersion=10.11.2-MariaDB&charset=utf8mb4"\nDATABASE_URL="postgresql://app:!ChangeMe!@127.0.0.1:5432/app?serverVersion=16&charset=utf8"\n';
  assert.equal(engineOf({ '.env': env }, 'symfony'), 'postgresql');
});

test('database signals: the Laravel default is weak', () => {
  const config = (engine) => ({ 'config/database.php': `<?php\nreturn [\n  'default' => env('DB_CONNECTION', '${engine}'),\n  'connections' => ['mariadb' => ['driver' => 'mariadb'], 'mysql' => [], 'pgsql' => []],\n];\n` });
  assert.equal(of(config('mysql'), 'laravel'), `${HEAD} Signals point to mysql (\`config/database.php\`). This is only the default of that file. To audit the database rules add "database: mysql" (and "mode: canon-first" when the file has no mode) to .ai/kanon.yml; this run audits no database rule.`);
  assert.equal(engineOf(config('pgsql'), 'laravel'), 'postgresql');
  for (const engine of ['sqlite', 'sqlsrv', 'mariadb']) assert.equal(of(config(engine), 'laravel'), null, engine);
  const strong = of({ ...config('mysql'), ...compose('postgres') }, 'laravel');
  assert.match(strong, /Signals point to postgresql \(`compose\.yaml`\)\. To audit/);
  assert.match(of({ ...config('mysql'), ...compose('mariadb') }, 'laravel'), /MariaDB found/);
  assert.equal(of(config('mysql'), 'symfony'), null);
  for (const name of ['.env.example', '.env.dist']) {
    for (const line of ['DB_CONNECTION=sqlite', 'export DB_CONNECTION="sqlsrv" # local', "DB_CONNECTION='other'\r"]) {
      assert.equal(of({ ...config('mysql'), [name]: `${line}\n` }, 'laravel'), null, `${name} ${line}`);
      assert.match(of({ ...config('mysql'), [name]: `${line}\n`, ...compose('postgres') }, 'laravel'), /Signals point to postgresql \(`compose\.yaml`\)\. To audit/, line);
    }
    for (const line of ['DB_CONNECTION=', 'DB_CONNECTION=""', 'DB_CONNECTION= # pick one', '# DB_CONNECTION=sqlite']) {
      assert.equal(engineOf({ ...config('mysql'), [name]: `${line}\n` }, 'laravel'), 'mysql', `${name} ${line}`);
    }
  }
  assert.equal(of({ 'app/config/database.php': config('mysql')['config/database.php'] }, 'laravel'), null);
});

test('database signals: a PHP comment is not the Laravel default, and a string that looks like one hides nothing', () => {
  const config = (body) => of({ 'config/database.php': `<?php\nreturn [\n${body}\n];\n` }, 'laravel');
  const mysql = "'default' => env('DB_CONNECTION', 'mysql'),";
  const sqlite = "'default' => env('DB_CONNECTION', 'sqlite'),";
  for (const body of [`${sqlite} // ${mysql}`, `${sqlite} # ${mysql}`, `/*\n${mysql}\n*/\n${sqlite}`, `${sqlite} /* ${mysql} */`, `/* ${mysql}`, `${sqlite} // don't\n// ${mysql}`]) assert.equal(config(body), null, body);
  for (const body of [`'url' => 'http://x', ${mysql}`, `"a" => "# \\" // x", ${mysql}`, `'a' => 'it\\'s /* x', ${mysql}`, `/* a */ ${mysql} // b`, `// don't\n${mysql}`, `'a' => 1, #[A] ${mysql}`]) assert.match(config(body) ?? '', /point to mysql/, body);
});

test('database signals: an engine whose skill is not installed is not proposed, and still counts against the other', () => {
  const mysqlOnly = (engine) => engine === 'mysql';
  assert.equal(of(compose('postgres'), 'node', mysqlOnly), null);
  assert.match(of({ ...compose('postgres'), 'package.json': pkg({ mysql2: '3' }) }, 'node', mysqlOnly), /more than one engine/);
  for (const files of [compose('mysql'), compose('mariadb'), { ...compose('postgres'), 'package.json': pkg({ mysql2: '3' }) }]) assert.equal(of(files, 'node', () => false), null);
});

test('database signals: a hostile line costs little time', () => {
  const spaces = ' '.repeat(1900);
  const repeated = (line) => `${line}\n`.repeat(200);
  const hostile = {
    'compose.yaml': repeated(`image:${spaces}"`) + repeated(`${spaces}- image: ${'a/'.repeat(40)}`) + `image: ${'x'.repeat(400000)}\n`,
    '.gitlab-ci.yml': repeated(`services:${spaces}[`) + 'services:\n' + repeated(`  -${spaces}{${spaces}name:${spaces}a b`),
    '.env.example': repeated(`DATABASE_URL=mysql:${'?serverVersion='.repeat(120)}`) + repeated(`DB_CONNECTION${spaces}x`),
    'config/packages/doctrine.yaml': repeated(`server_version:${'mariad'.repeat(300)}`),
    'config/database.php': repeated(`env(${spaces}'DB_CONNECTION'${spaces}x`),
    'package.json': `{"dependencies":{${spaces}}`,
  };
  const inputs = [
    hostile,
    { 'compose.yaml': repeated(`image: ${'${a'.repeat(600)}`), '.gitlab-ci.yml': 'services:\n' + repeated(`  - ${'${a}'.repeat(450)} x`) },
    ...["\\'", '\\"', '/*', "'", '#[', '/'].map((part) => ({ 'config/database.php': part.repeat(Math.floor(500000 / part.length)) })),
  ];
  for (const files of inputs) {
    for (const framework of ['laravel', 'symfony', 'php', 'node']) {
      const started = Date.now();
      of(files, framework);
      assert.ok(Date.now() - started < 500, `${framework} took ${Date.now() - started} ms`);
    }
  }
});

// ---- the script itself --------------------------------------------------------------------------

const gitIn = (dir, args) => {
  const run = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
};
const temp = (prefix) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const write = (dir, files) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
};
const makeRepo = (files) => {
  const dir = temp('kanon-db-repo-');
  gitIn(dir, ['init', '-q']);
  gitIn(dir, ['config', 'user.name', 't']);
  gitIn(dir, ['config', 'user.email', 't@example.com']);
  write(dir, files);
  gitIn(dir, ['add', '-A']);
  gitIn(dir, ['commit', '-q', '--allow-empty', '-m', 'fixture']);
  return dir;
};
// A copy of the scripts next to fake engine skills, so that the default availability check finds them.
const withSkills = (skills = ['mysql-kanon', 'postgresql-kanon']) => {
  const root = temp('kanon-db-skills-');
  cpSync(here, path.join(root, 'kanon-pr-audit', 'scripts'), { recursive: true });
  for (const skill of skills) mkdirSync(path.join(root, skill, 'references'), { recursive: true });
  return path.join(root, 'kanon-pr-audit', 'scripts', 'database-signals.mjs');
};
const script = withSkills();
const run = (repo, framework, ...extra) => spawnSync('node', [script, '--framework', framework, '--repo', repo, ...extra], { encoding: 'utf8' });
const MODES = [['--head', 'HEAD'], ['--worktree']];
const shellWords = (line) => JSON.parse(spawnSync('sh', ['-c', `node -e 'console.log(JSON.stringify(process.argv.slice(1)))' -- ${line}`], { encoding: 'utf8' }).stdout);

test('database signals: --head and --worktree agree, for each framework, and nothing found prints nothing', () => {
  const repo = makeRepo({ 'b/compose.yaml': 'image: mysql\n', 'a/compose.yaml': 'image: mysql\n', '.github/workflows/ci.yml': 'image: mysql\n', 'vendor/x/compose.yaml': 'image: postgres\n', 'node_modules/y/package.json': pkg({ pg: '8' }) });
  const none = makeRepo({ 'composer.json': '{}\n' });
  for (const framework of ['laravel', 'symfony', 'php', 'node']) {
    const [head, tree] = MODES.map((mode) => run(repo, framework, ...mode));
    assert.equal(head.status, 0, head.stderr);
    assert.match(head.stdout, /^--note 'Database not declared in the \.ai\/kanon\.yml that this audit reads\. Signals point to mysql \(`\.github\/workflows\/ci\.yml`, `a\/compose\.yaml`, `b\/compose\.yaml`\)\./);
    assert.equal(tree.stdout, head.stdout, framework);
    for (const mode of MODES) {
      const quiet = run(none, framework, ...mode);
      assert.deepEqual([quiet.status, quiet.stdout, quiet.stderr], [0, '', ''], framework);
    }
  }
});

test('database signals: only a committed .env counts for Symfony', () => {
  const repo = makeRepo({ '.gitignore': '.env\n' });
  write(repo, { '.env': 'DATABASE_URL=mysql://u@h/db\n' });
  for (const mode of MODES) assert.equal(run(repo, 'symfony', ...mode).stdout, '', mode.join(' '));
  const committed = makeRepo({ '.env': 'DATABASE_URL=mysql://u@h/db\n' });
  for (const mode of MODES) assert.match(run(committed, 'symfony', ...mode).stdout, /point to mysql \(`\.env`\)/, mode.join(' '));
});

test('database signals: a password in DATABASE_URL never appears in the output', () => {
  const url = 'DATABASE_URL="mysql://admin:S3cretPassw0rd@db.internal:3306/shop?serverVersion=8.4"\n';
  const cases = [
    { '.env.example': url },
    { '.env.example': url, 'compose.yaml': 'image: postgres\n' },
    { '.env.example': url.replace('8.4', '10.11.2-MariaDB') },
    { 'package.json': '{"dependencies": "S3cretPassw0rd' },
  ];
  for (const files of cases) {
    const repo = makeRepo(files);
    for (const mode of MODES) {
      const out = run(repo, 'php', ...mode);
      assert.equal(out.status, 0, out.stderr);
      assert.doesNotMatch(out.stdout + out.stderr, /S3cret|admin|db\.internal|shop|3306|10\.11/);
    }
  }
});

test('database signals: a skill that is not installed next to the script gets no proposal', () => {
  const repo = makeRepo({ 'compose.yaml': 'image: postgres\n' });
  for (const skills of [[], ['mysql-kanon']]) {
    const out = spawnSync('node', [withSkills(skills), '--framework', 'php', '--repo', repo, '--head', 'HEAD'], { encoding: 'utf8' });
    assert.deepEqual([out.status, out.stdout], [0, ''], skills.join());
  }
});

test('database signals: a file name with a quote and a backtick stays one argument and one code span', () => {
  const repo = makeRepo({ "compose.it's`[x](evil)\u0001.yaml": 'image: mysql\n' });
  const out = run(repo, 'node', '--head', 'HEAD');
  assert.equal(out.status, 0, out.stderr);
  assert.ok(!/[\u0000-\u0009\u000b-\u001f]/.test(out.stdout));
  const words = shellWords(out.stdout);
  assert.deepEqual([words.length, words[0]], [2, '--note']);
  assert.ok(words[1].includes('`"compose.it\'s\\u0060[x](evil)\\u0001.yaml"`'), words[1]);
});

test('database signals: bad input is refused with exit 2', () => {
  const repo = makeRepo({ 'sub/README.md': 'x\n' });
  assert.equal(run(repo, 'nextjs', '--head', 'HEAD').status, 2);
  assert.equal(run(repo, 'php').status, 2);
  assert.equal(run(repo, 'php', '--head', 'HEAD', '--worktree').status, 2);
  assert.equal(run(repo, 'php', '--nope').status, 2);
  for (const mode of MODES) {
    const sub = run(path.join(repo, 'sub'), 'php', ...mode);
    assert.equal(sub.status, 2);
    assert.match(sub.stderr, /top level/);
  }
});
