"""Shared helpers for the discovery tests: the fixture client repo, the work folder, a snapshot."""
import atexit
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = os.path.dirname(HERE)
SCRIPTS = os.path.join(SKILL, "scripts")
REPO_ROOT = os.path.dirname(os.path.dirname(SKILL))
FIXTURES = os.path.join(HERE, "fixtures")
CLIENT = os.path.join(FIXTURES, "client")
EXPECTED = os.path.join(FIXTURES, "expected")
NEXTJS_CLIENT = os.path.join(FIXTURES, "nextjs-client")
EXPECTED_NEXTJS = os.path.join(FIXTURES, "expected-nextjs")
PHP_CLIENT = os.path.join(FIXTURES, "php-client")
EXPECTED_PHP = os.path.join(FIXTURES, "expected-php")
RECORDS = os.path.join(FIXTURES, "records")
RECORDS_DISCOVERY = os.path.join(FIXTURES, "records-discovery")
MODEL = "claude-opus-5-5"


def put_git_itself_on_path():
    """Put the folder of the git program first on PATH.

    On macOS /usr/bin/git is a launcher that looks the real git up on every call, which takes about as long as the call
    itself, and these tests start git thousands of times.
    """
    folder = subprocess.run(["git", "--exec-path"], check=True, capture_output=True, text=True).stdout.strip()
    if os.access(os.path.join(folder, "git"), os.X_OK):
        os.environ["PATH"] = folder + os.pathsep + os.environ["PATH"]


put_git_itself_on_path()

# No background git maintenance in the test repositories, see tests/gitconfig.
GIT_ENV = {
    **os.environ,
    "GIT_CONFIG_GLOBAL": os.path.join(HERE, "..", "..", "..", "tests", "gitconfig"),
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_AUTHOR_NAME": "t",
    "GIT_AUTHOR_EMAIL": "t@example.com",
    "GIT_COMMITTER_NAME": "t",
    "GIT_COMMITTER_EMAIL": "t@example.com",
}


def load_script(name):
    """Load a script from scripts/ by path. Raises FileNotFoundError when the script is missing."""
    path = os.path.join(SCRIPTS, name)
    spec = importlib.util.spec_from_file_location(name.replace("-", "_").removesuffix(".py"), path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def git(cwd, *args):
    return subprocess.run(
        ["git", *args], cwd=cwd, env=GIT_ENV, check=True, capture_output=True, text=True
    ).stdout.strip()


def put(root, rel, content=""):
    path = os.path.join(root, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = content if isinstance(content, bytes) else content.encode("utf-8")
    with open(path, "wb") as handle:
        handle.write(data)


def read(root, rel):
    with open(os.path.join(root, rel), encoding="utf-8") as handle:
        return handle.read()


def run_script(name, *args, cwd=None):
    """Run scripts/<name> as a command. Returns (exit code, stdout, stderr)."""
    done = subprocess.run(
        [sys.executable, os.path.join(SCRIPTS, name), *args],
        cwd=cwd, env=GIT_ENV, capture_output=True, text=True,
    )
    return done.returncode, done.stdout, done.stderr


def skill_copy_in(folder):
    """Copy the Kanon and this skill into folder/kanon, as a client repo that vendors them would hold. Returns the copied skill folder."""
    kanon = os.path.join(folder, "kanon")
    for rel in ("catalog", "laravel-kanon/references", "symfony-kanon/references", "php-kanon/references", "nextjs-kanon/references"):
        shutil.copytree(os.path.join(REPO_ROOT, "kanon", rel), os.path.join(kanon, rel))
    skill = os.path.join(kanon, "standards-discovery")
    shutil.copytree(SKILL, skill, ignore=shutil.ignore_patterns("tests", "__pycache__"))
    return skill


def run_json(name, *args, cwd=None):
    code, out, err = run_script(name, *args, cwd=cwd)
    try:
        return code, json.loads(out)
    except ValueError:
        raise AssertionError(f"{name} printed no JSON (exit {code}): {out!r} {err!r}")


def snapshot(root):
    """Every file under root, .git included: bytes (or link target) and mtime, plus every folder. A link to a folder counts as a file."""
    seen = {}
    for folder, dirs, files in os.walk(root):
        links = [name for name in dirs if os.path.islink(os.path.join(folder, name))]
        for name in dirs:
            if name not in links:
                seen[os.path.relpath(os.path.join(folder, name), root) + "/"] = None
        for name in files + links:
            path = os.path.join(folder, name)
            stat = os.lstat(path)
            if os.path.islink(path):
                content = "link:" + os.readlink(path)
            else:
                with open(path, "rb") as handle:
                    content = hashlib.sha256(handle.read()).hexdigest()
            seen[os.path.relpath(path, root)] = (content, stat.st_mtime_ns)
    return seen


_templates = {}


def copy_of(build, dest):
    """What build(dest) makes and returns, as a copy of one that is built once per test process.

    Nothing may write to the original. TempDirs checks that after each test class.
    """
    if build not in _templates:
        folder = tempfile.mkdtemp()
        atexit.register(shutil.rmtree, folder, True)
        repo = os.path.join(folder, "repo")
        info = build(repo)
        _templates[build] = (repo, info, snapshot(repo))
    repo, info, _ = _templates[build]
    shutil.copytree(repo, dest, symlinks=True)
    return dict(info)


def check_originals():
    """Raise when a test wrote to an original that copy_of keeps. The next copy_of builds a changed one again."""
    changed = []
    for build, (repo, _, before) in list(_templates.items()):
        after = snapshot(repo)
        if after != before:
            del _templates[build]
            changed += [os.path.join(repo, path) for path in sorted(set(before) | set(after)) if before.get(path) != after.get(path)]
    if changed:
        raise AssertionError("a test wrote to the original fixture repository, not to its copy: " + ", ".join(changed))


def build_client(dest):
    """The fixture repo in dest: three commits, a feature branch, CLAUDE.fixture.md as CLAUDE.md and AGENTS.fixture.md as AGENTS.md.

    Returns {"read_at", "commit_2"}. The rename keeps a second CLAUDE.md and AGENTS.md out of this repo's tree.
    """
    shutil.copytree(CLIENT, dest)
    for name in ("CLAUDE", "AGENTS"):
        os.rename(os.path.join(dest, f"{name}.fixture.md"), os.path.join(dest, f"{name}.md"))
    git(dest, "init", "-q", "-b", "main")
    # The scripts drop every GIT_* variable, so the identity for place's commit-tree lives in the repo.
    git(dest, "config", "user.name", "t")
    git(dest, "config", "user.email", "t@example.com")
    setup = ["CLAUDE.md", "AGENTS.md", ".php-cs-fixer.dist.php", "composer.json", ".aiignore", "app/Legacy/OldBilling.php"]
    handlers = ["app/Orders/CreateOrderHandler.php", "app/Orders/CancelOrderHandler.php"]
    rest = ["app/Http/Controllers/OrderController.php", "tests/Orders/CreateOrderHandlerTest.php"]
    shas = []
    for paths, subject in (
        (setup, "chore: project setup"),
        (handlers, "feat(orders): create and cancel handlers"),
        (rest, "feat(orders): order handlers"),
    ):
        git(dest, "add", "--", *paths)
        git(dest, "commit", "-q", "-m", subject)
        shas.append(git(dest, "rev-parse", "HEAD"))
    git(dest, "branch", "feature/ORD-12-cancel-refund")
    return {"read_at": shas[2], "commit_2": shas[1][:10]}


def build_nextjs_client(dest, files=None):
    """The Next.js fixture repo in dest: one commit, AGENTS.fixture.md as AGENTS.md. Returns {"read_at"}.

    files maps a repo-relative path to its content, or to None to leave it out. It is applied before the commit.
    """
    shutil.copytree(NEXTJS_CLIENT, dest)
    os.rename(os.path.join(dest, "AGENTS.fixture.md"), os.path.join(dest, "AGENTS.md"))
    for rel, content in (files or {}).items():
        if content is None:
            os.remove(os.path.join(dest, rel))
        else:
            put(dest, rel, content)
    git(dest, "init", "-q", "-b", "main")
    git(dest, "config", "user.name", "t")
    git(dest, "config", "user.email", "t@example.com")
    git(dest, "add", "--all")
    git(dest, "commit", "-q", "-m", "chore: project setup")
    return {"read_at": git(dest, "rev-parse", "HEAD")}


def build_php_client(dest):
    """The plain-PHP fixture repo in dest: one commit, AGENTS.fixture.md as AGENTS.md. Returns {"read_at"}."""
    shutil.copytree(PHP_CLIENT, dest)
    os.rename(os.path.join(dest, "AGENTS.fixture.md"), os.path.join(dest, "AGENTS.md"))
    git(dest, "init", "-q", "-b", "main")
    git(dest, "config", "user.name", "t")
    git(dest, "config", "user.email", "t@example.com")
    git(dest, "add", "--all")
    git(dest, "commit", "-q", "-m", "chore: project setup")
    return {"read_at": git(dest, "rev-parse", "HEAD")}


_policy_and_inventory = {}


def policy_and_inventory(record, repo, fresh=False):
    """What the real policy check and the real inventory print for record and repo.

    Both run once per test process for the same record and the same files in repo, .git included. A test that needs the
    two runs themselves, for example to see that they write nothing to repo, passes fresh=True.
    """
    with open(record, "rb") as handle:
        key = (record, handle.read(), tuple(
            (path, os.lstat(os.path.join(repo, path)).st_mode, seen and seen[0]) for path, seen in sorted(snapshot(repo).items())
        ))
    if fresh or key not in _policy_and_inventory:
        code, policy, err = run_script("check-policy.py", "--record", record, "--repo", repo, "--model", MODEL)
        assert code == 0, (policy, err)
        with tempfile.TemporaryDirectory() as folder:
            put(folder, "policy.json", policy)
            code, inventory, err = run_script("inventory.py", "--policy", os.path.join(folder, "policy.json"), "--repo", repo)
        assert code == 0, (inventory, err)
        _policy_and_inventory[key] = (policy, inventory)
    return _policy_and_inventory[key]


def make_work(client, dest, record, repo, expected=EXPECTED, fresh=False):
    """A work folder for the fixture client: the expected files with their placeholders filled,
    and policy.json and inventory.json as the real scripts print them. fresh: see policy_and_inventory."""
    shutil.copytree(expected, dest)
    text = read(dest, "standards-report.md").replace("READ_AT", client["read_at"]).replace("COMMIT_2", client.get("commit_2", ""))
    put(dest, "standards-report.md", text)
    policy, inventory = policy_and_inventory(record, repo, fresh)
    put(dest, "policy.json", policy)
    put(dest, "inventory.json", inventory)
    return dest


class TempDirs(unittest.TestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        check_originals()

    def tmp(self):
        path = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, path, True)
        return path

    def client(self):
        repo = os.path.join(self.tmp(), "client")
        info = copy_of(build_client, repo)
        return repo, info

    def nextjs_client(self, files=None):
        repo = os.path.join(self.tmp(), "nextjs-client")
        return repo, build_nextjs_client(repo, files) if files else copy_of(build_nextjs_client, repo)

    def nextjs_work_for(self, repo, info, record=None):
        record = record or os.path.join(RECORDS, "allowing.md")
        return make_work(info, os.path.join(self.tmp(), "work"), record, repo, EXPECTED_NEXTJS)

    def php_client(self):
        repo = os.path.join(self.tmp(), "php-client")
        return repo, copy_of(build_php_client, repo)

    def php_work_for(self, repo, info, record=None):
        record = record or os.path.join(RECORDS, "allowing.md")
        return make_work(info, os.path.join(self.tmp(), "work"), record, repo, EXPECTED_PHP)

    def work_for(self, repo, info, record=None, fresh=False):
        record = record or os.path.join(RECORDS, "allowing.md")
        return make_work(info, os.path.join(self.tmp(), "work"), record, repo, fresh=fresh)
