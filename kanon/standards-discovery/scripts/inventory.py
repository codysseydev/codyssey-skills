#!/usr/bin/env python3
"""List what the discovery pass may read in a client's repo.

  inventory.py --policy <policy.json> --repo <dir>

--policy is the JSON that check-policy.py printed on `continue`. One JSON object on stdout.
Exit 0 for `inventory` and `no-code`, 1 for `stop`, 2 for bad usage.

The universe is the tree of the `read_at` commit, never a folder walk. Paths the client's ignore
files cover, symlinks and submodules appear in no list. The ignore files are read from `read_at`
through git, never from policy.json, and a working-tree copy that differs stops the run. A listed
file whose working-tree bytes differ from `read_at` stops it too. The script never reads the repo's
index (reading a split index changes the mtime of its shared file) and runs no command that writes
in the repo: every call is `git --no-optional-locks`, with hooks, fsmonitor and the split index
turned off. Stdlib only.
"""
import argparse
import collections
import importlib.util
import json
import os
import re
import stat
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
IGNORE_FILES = (".aiignore", ".cursorignore")
DROPPED_FOLDERS = ("vendor", "node_modules")
SYMLINK, GITLINK = "120000", "160000"
REGULAR = ("100644", "100755")
NOT_A_FILE = {SYMLINK: "symlink", GITLINK: "gitlink", "040000": "folder"}
GIT_CONFIG = (
    "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.splitIndex=false",
    "-c", "log.showSignature=false",
)

_DOCS_TEXT = r"(\.(md|markdown|rst|txt))?"
SOURCE_KINDS = {
    "instructions": [
        r"(.*/)?CLAUDE\.md", r"(.*/)?AGENTS\.md", r"\.cursor/rules/.*", r"\.cursorrules", r"\.github/copilot-instructions\.md",
        r"\.ai/rules/.*\.md",
    ],
    "docs": [
        rf"(?i)readme{_DOCS_TEXT}", rf"(?i)(\.github/|docs/)?contributing{_DOCS_TEXT}", r"docs/.*\.(md|markdown|rst|txt)",
    ],
    "linters": [
        r"(.*/)?\.php-cs-fixer(\.dist)?\.php", r"(.*/)?pint\.json", r"(.*/)?\.?phpcs\.xml(\.dist)?",
        r"(.*/)?phpstan(\.dist)?\.neon(\.dist)?", r"(.*/)?deptrac\.ya?ml", r"(.*/)?phparkitect\.php", r"(.*/)?rector\.php",
        r"(.*/)?eslint\.config\.(js|mjs|cjs|ts|mts|cts)", r"(.*/)?\.eslintrc(\.(js|cjs|json|ya?ml))?",
        r"(.*/)?\.oxlintrc\.json", r"(.*/)?oxlint\.config\.(js|mjs|cjs|ts|mts|cts)",
    ],
    "ci": [r"\.github/workflows/.*\.ya?ml", r"\.gitlab-ci\.yml", r"bitbucket-pipelines\.yml", r"Jenkinsfile"],
    "scripts": [r"(.*/)?composer\.json", r"(.*/)?package\.json"],
    "pr_templates": [
        r"(?i)(\.github/|docs/)?pull_request_template\.md", r"(?i)\.github/pull_request_template/.*\.md",
    ],
    "architecture_tests": [r"(?i)(.*/)?tests?/arch(itecture)?/.*\.php", r"(.*/)?[A-Za-z0-9_]*Arch(itecture)?Test\.php"],
    "framework_config": [
        r"config/packages/.*\.(ya?ml|php)", r"config/routes\.[a-z]+", r"config/routes/.*\.(ya?ml|php|xml)",
        r"config/services(_[a-z]+)?\.(ya?ml|php|xml)", r"config/bundles\.php",
        r"(.*/)?tsconfig(\.[A-Za-z0-9_-]+)?\.json", r"(.*/)?next\.config\.(js|mjs|cjs|ts|mts|cts)",
    ],
}
SOURCE_RE = {kind: [re.compile(p) for p in patterns] for kind, patterns in SOURCE_KINDS.items()}
CODE_FILE = re.compile(r".*\.(php|js|jsx|ts|tsx|mjs|cjs|vue|py|rb|go|java|kt|cs|rs)")
CONFIG_FILE = re.compile(r".*\.config\.[a-z]+")


class Stop(Exception):
    pass


def git(repo, *args, index=None, input=None):
    """The one git runner of the three scripts. Returns the CompletedProcess.

    It drops every GIT_* variable of the caller, so no outside GIT_DIR, GIT_INDEX_FILE or config
    reaches git, and sets GIT_INDEX_FILE only when index is given. Replace refs and lazy fetches
    from a promisor remote are off, and the client's hooks, fsmonitor, split index and signature
    checks (which run gpg.program) never run.
    """
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update(GIT_NO_REPLACE_OBJECTS="1", GIT_NO_LAZY_FETCH="1")
    if index:
        env["GIT_INDEX_FILE"] = index
    return subprocess.run(["git", "--no-optional-locks", *GIT_CONFIG, "-C", repo, *args], capture_output=True, env=env, input=input)


def require_top_level(repo):
    """Raises Stop unless repo is the top level of a git work tree. Every path in the output is relative to it."""
    spec = importlib.util.spec_from_file_location("check_policy", os.path.join(HERE, "check-policy.py"))
    policy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(policy)
    try:
        policy.require_top_level(repo)
    except RuntimeError as error:
        raise Stop(str(error))


def _text(proc):
    return proc.stdout.decode("utf-8", "replace")


MISSING = "is not in the local object store (a partial clone?), and the scripts never fetch. Fetch it, then rerun"


def log(repo, *args):
    """git log without rename detection, which would need old blobs. Raises Stop when it fails."""
    proc = git(repo, "log", "--no-renames", *args)
    if proc.returncode != 0:
        raise Stop(f"git log failed: {proc.stderr.decode('utf-8', 'replace').strip()}")
    return proc


def _names(proc):
    return [name for name in _text(proc).split("\0") if name]


def ignore_files_at(repo, sha):
    """{name: bytes} of the root ignore files at sha, names matched without regard to case.

    Raises Stop when one is a symlink, a folder or a gitlink, or cannot be read: its patterns are unknown.
    """
    listed = git(repo, "ls-tree", "-z", "--full-tree", sha)
    if listed.returncode != 0:
        raise Stop(f"cannot list the tree of {sha}")
    found = {}
    for entry in _names(listed):
        meta, _, name = entry.partition("\t")
        mode, _, oid = meta.split()
        if name.casefold() not in IGNORE_FILES:
            continue
        if mode not in REGULAR:
            kind = NOT_A_FILE.get(mode, f"mode {mode}")
            raise Stop(f"{name} at {sha[:7]} is a {kind}, not a regular file, so the ignore patterns are unknown")
        shown = git(repo, "cat-file", "blob", oid)
        if shown.returncode != 0:
            raise Stop(f"{name} at {sha[:7]} {MISSING}")
        found[name] = shown.stdout
    return found


def require_same_ignore_files(repo, committed):
    """Raises Stop when a root ignore file in the working tree differs from the committed one, or exists on one side only."""
    try:
        names = [name for name in os.listdir(repo) if name.casefold() in IGNORE_FILES]
        on_disk = {}
        for name in names:
            path = os.path.join(repo, name)
            if stat.S_ISREG(os.lstat(path).st_mode):
                with open(path, "rb") as handle:
                    on_disk[name] = handle.read()
            else:
                on_disk[name] = None
    except OSError as error:
        raise Stop(f"cannot read the ignore files in the working tree: {error}")
    differ = sorted(name for name in set(on_disk) | set(committed) if on_disk.get(name) is None or on_disk[name] != committed.get(name))
    if differ:
        raise Stop(", ".join(differ) + " in the working tree differs from read_at. Commit or restore it, then rerun")


def ignored_paths(repo, sha, committed):
    """Every path in the tree of sha that an ignore file at sha covers.

    Each file is matched in its own git run and the results are joined, so a `!` line in one file
    cannot bring back a path the other hides.
    """
    ignored = set()
    for blob in committed.values():
        ignored |= ignored_by(repo, blob, sha)
    return ignored


def ignored_by(repo, blob, sha):
    """The paths of the tree of sha that an ignore file holding blob covers, by git's own matcher.

    git reads the bytes as it reads any ignore file (a BOM, comments, escaped spaces), from a copy
    outside the repo. The tree is read into a temporary index there too; the repo's index is never read.
    """
    with tempfile.TemporaryDirectory(prefix="ignored-by-") as scratch:
        patterns = os.path.join(scratch, "patterns")
        with open(patterns, "wb") as handle:
            handle.write(blob)
        index = os.path.join(scratch, "index")
        if git(repo, "read-tree", sha, index=index).returncode != 0:
            raise Stop(f"cannot read the tree of {sha}")
        proc = git(repo, "ls-files", "-z", "-c", "-i", f"--exclude-from={patterns}", index=index)
    if proc.returncode != 0:
        raise Stop(f"git ls-files failed: {proc.stderr.decode('utf-8', 'replace').strip()}")
    return set(_names(proc))


def tracked_entries(repo, sha):
    """{path: (blob oid, byte size)} for the regular files in the tree of sha, without links and submodules and without vendor folders.

    The size is None when the blob is not in the local object store."""
    proc = git(repo, "ls-tree", "-r", "-l", "-z", "--full-tree", sha)
    if proc.returncode != 0:
        raise Stop(f"git ls-tree failed: {proc.stderr.decode('utf-8', 'replace').strip()}")
    entries = {}
    for entry in _names(proc):
        meta, _, path = entry.partition("\t")
        mode, _, oid, size = meta.split()
        if mode in (SYMLINK, GITLINK):
            continue
        if set(path.split("/")) & set(DROPPED_FOLDERS):
            continue
        entries[path] = (oid, int(size) if size.isdigit() else None)
    return entries


def tracked_files(repo, sha):
    """The regular files in the tree of sha, sorted."""
    return sorted(tracked_entries(repo, sha))


def classify(files):
    return {kind: sorted(f for f in files if any(p.fullmatch(f) for p in patterns)) for kind, patterns in SOURCE_RE.items()}


def sibling_kind(path):
    stem = path.rsplit("/", 1)[-1].removesuffix(".php")
    last_word = re.search(r"[A-Z][a-z0-9]+$", stem)
    return last_word.group(0) if last_word else stem


MAX_KINDS = 25
MAX_PER_KIND = 3
# A sibling is a pattern to read, not a data file. A class past 32 KiB is a seeder or a generated table: its first
# lines show the pattern and the rest is rows. It would take a third of a 100 KB reader group alone. In the test
# runs the largest class file was 19 KB apart from two seeders of 57 KB and 106 KB.
MAX_SIBLING_BYTES = 32 * 1024
# One pass over the file. Comments, strings and `new class` are matched first and skipped, so only a real declaration
# reaches the last alternative. An unterminated string or comment runs to the end of the text, as PHP reads it, so a failed
# start never rescans the rest of the file. `#[` starts an attribute, not a comment, and the attribute's own text is just scanned.
PHP_TOKEN = re.compile(
    r"""/\*.*?(?:\*/|\Z)|//[^\n]*|\#(?!\[)[^\n]*|'(?:\\.|[^'\\])*(?:'|\\?\Z)|"(?:\\.|[^"\\])*(?:"|\\?\Z)
    |\bnew[ \t\r\n]+(?:readonly[ \t\r\n]+)?class\b
    |(?P<declaration>(?<![\w$:>\\])(?:class|interface|trait|enum)[ \t\r\n]+[A-Za-z_\x80-\U0010ffff])""",
    re.DOTALL | re.VERBOSE,
)


def declares_class(text):
    """True when text declares a class, interface, trait or enum outside a comment or a string, on any line."""
    return any(found.group("declaration") for found in PHP_TOKEN.finditer(text))


def read_blobs(repo, wanted):
    """{path: text} for wanted, a {path: oid} map, through one `git cat-file --batch`. Raises Stop on a blob that is not in the object store."""
    paths = list(wanted)
    proc = git(repo, "cat-file", "--batch", input="".join(f"{wanted[path]}\n" for path in paths).encode())
    if proc.returncode != 0:
        raise Stop(f"git cat-file failed: {proc.stderr.decode('utf-8', 'replace').strip()}")
    data, position, found = proc.stdout, 0, {}
    for path in paths:
        end = data.find(b"\n", position)
        if end < 0:
            raise Stop(f"git cat-file printed no answer for {path}")
        header = data[position:end].decode("utf-8", "replace").split()
        if len(header) != 3 or header[1] != "blob":
            raise Stop(f"{path} {MISSING}")
        if not header[2].isdigit() or end + 1 + int(header[2]) > len(data):
            raise Stop(f"git cat-file printed a cut-off answer for {path}")
        size = int(header[2])
        found[path] = data[end + 1:end + 1 + size].decode("utf-8", "replace")
        position = end + 1 + size + 1
    return found


def class_files(repo, php_files, entries):
    """The PHP files that declare a class, interface, trait or enum, at most MAX_SIBLING_BYTES each."""
    small = {path: entries[path][0] for path in php_files if not path.endswith(".blade.php") and (entries[path][1] or 0) <= MAX_SIBLING_BYTES}
    return [path for path, text in read_blobs(repo, small).items() if declares_class(text)] if small else []


ARCHITECTURE_CONFIG = re.compile(r"(.*/)?(phparkitect\.php|deptrac\.ya?ml|phpstan(\.dist)?\.neon(\.dist)?)")
PATH_RUN = re.compile(r"[\w./-]+")
IN_A_TEST_FOLDER = re.compile(r"(?<!\w)tests?/")
ABSTRACT_CLASS = re.compile(r"^[ \t]*(?:#\[[^\]\n]*\][ \t]*)*abstract[ \t]+(?:readonly[ \t]+)?class[ \t]", re.MULTILINE)


def named_test_files(text):
    """The `.php` paths in text that sit under a test/ or tests/ folder. Linear in len(text): it splits into runs of
    path characters and looks at each run once, with no pattern that backtracks across a long line."""
    return [run for run in PATH_RUN.findall(text) if run.endswith(".php") and IN_A_TEST_FOLDER.search(run)]


def architecture_tests(repo, files, entries, sources):
    """The architecture tests and the test base classes among files, sorted.

    The path kinds (a tests/Architecture folder, an ArchTest file), every abstract class in a file named
    *TestCase.php, and the existing test files that phparkitect, deptrac or PHPStan configs name by path.
    """
    found = set(sources["architecture_tests"])
    present = set(files)
    base_classes = {path: entries[path][0] for path in files if path.endswith("TestCase.php")}
    found |= {path for path, text in read_blobs(repo, base_classes).items() if ABSTRACT_CLASS.search(text)}
    configs = {path: entries[path][0] for path in sources["linters"] if ARCHITECTURE_CONFIG.fullmatch(path)}
    for text in read_blobs(repo, configs).values():
        for named in named_test_files(text[:MAX_SIBLING_BYTES]):
            candidate = re.sub(r"^(?:\.{0,2}/)+", "", named)
            found |= {candidate} & present
    return sorted(found)


def limit_kinds(repo, sha, kinds):
    """{kind: up to MAX_PER_KIND paths} for the MAX_KINDS kinds with the most paths, sorted by kind.

    kinds maps a kind to its paths. Kinds tied on path count are kept by name, and each kind lists the paths most
    recently committed before sha first. PHP and TypeScript siblings share this.
    """
    order = _names(log(repo, "--format=", "--name-only", "-z", sha, "--"))
    rank = {}
    for index, name in enumerate(order):
        rank.setdefault(name, index)
    biggest = sorted(kinds, key=lambda kind: (-len(kinds[kind]), kind))[:MAX_KINDS]
    return {kind: sorted(kinds[kind], key=lambda p: (rank.get(p, len(order)), p))[:MAX_PER_KIND] for kind in sorted(biggest)}


def php_siblings(repo, php_files, sha, entries):
    """Up to 3 PHP files for each of the 25 class kinds with the most files, the most recently committed before sha first.

    Only class files count: a file with no class, interface, trait or enum (a bootstrap script, an index, a config
    array), a Blade template and a file over MAX_SIBLING_BYTES form no kind. Kinds tied on file count are kept by name.
    """
    kinds = collections.defaultdict(list)
    for path in class_files(repo, php_files, entries):
        kinds[sibling_kind(path)].append(path)
    return limit_kinds(repo, sha, kinds)


# The files a Next.js app/ folder reads by name. Their stem is the kind, because every folder holds a page or a layout
# and the folder name says nothing about the file's role.
NEXT_ROUTE_FILES = {"page", "layout", "template", "loading", "error", "global-error", "not-found", "route", "default"}


def ts_sibling_kind(path):
    """The kind of a TypeScript file: the stem of a Next.js route file under an app folder, else the parent folder.

    A file at the repo root has no folder, so its stem is the kind."""
    *folders, name = path.split("/")
    stem = name.removesuffix(".tsx").removesuffix(".ts")
    if "app" in folders and stem in NEXT_ROUTE_FILES:
        return stem
    return folders[-1] if folders else stem


def ts_siblings(repo, code, sha, entries):
    """Up to 3 .ts and .tsx files for each of the 25 folder kinds with the most files, the most recently committed before sha first.

    A declaration file (*.d.ts) and a file over MAX_SIBLING_BYTES form no kind. Tests and stories count, and so does
    a file with no export: the report reads a sibling for its pattern, and the checker accepts only paths listed here.
    """
    kinds = collections.defaultdict(list)
    for path in code:
        if path.endswith((".ts", ".tsx")) and not path.endswith(".d.ts") and (entries[path][1] or 0) <= MAX_SIBLING_BYTES:
            kinds[ts_sibling_kind(path)].append(path)
    return limit_kinds(repo, sha, kinds)


def is_nextjs(repo, entries):
    """True when the tree has no root composer.json and the root package.json lists `next` as a dependency.

    Reads the blob through git. A package.json that is missing, unreadable, not JSON, not an object or with a
    dependencies section that is not an object means no: it never raises, so a PHP repo with a broken one is unchanged.
    peerDependencies alone do not count. SKILL.md states the same rule."""
    if "composer.json" in entries or "package.json" not in entries:
        return False
    shown = git(repo, "cat-file", "blob", entries["package.json"][0])
    if shown.returncode != 0:
        return False
    try:
        package = json.loads(shown.stdout.decode("utf-8"))
    except (ValueError, RecursionError):
        return False
    if not isinstance(package, dict):
        return False
    return any(isinstance(package.get(section), dict) and "next" in package[section] for section in ("dependencies", "devDependencies", "optionalDependencies"))


def siblings(repo, code, sha, entries):
    """The sibling files among code, grouped by kind: TypeScript files in a Next.js project, PHP classes in any other."""
    if is_nextjs(repo, entries):
        return ts_siblings(repo, code, sha, entries)
    return php_siblings(repo, [f for f in code if f.endswith(".php")], sha, entries)


FULL_SHA = re.compile(r"[0-9a-f]{40}")


def commit_subjects(repo, sha):
    """The last 50 commits reachable from sha as [{"sha", "subject"}], newest first, so a reader can cite commit:<sha>.

    The output is NUL-separated (`-z` with %H%x00%s), so a subject holding a vertical tab, U+0085 or any other
    character that str.splitlines() breaks on stays one subject. Raises Stop when a sha is not 40 hex digits.
    """
    fields = _text(log(repo, "-z", "-50", "--format=%H%x00%s", sha, "--")).split("\0")
    if fields and fields[-1] == "":
        fields.pop()
    if len(fields) % 2:
        raise Stop("git log printed commit subjects in a shape the script does not read")
    subjects = []
    for found, subject in zip(fields[0::2], fields[1::2]):
        if not FULL_SHA.fullmatch(found):
            raise Stop("git log printed a commit id that is not 40 hex digits")
        subjects.append({"sha": found, "subject": subject})
    return subjects


def branches(repo):
    names = []
    for ref in _text(git(repo, "for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes")).splitlines():
        if ref.endswith("/HEAD"):
            continue
        names.append(ref.removeprefix("refs/heads/").removeprefix("refs/remotes/"))
    return sorted(names)


def listing(repo, sha, ignored):
    """What may be read at commit sha: {"tracked", "sources", "code", "siblings", "sizes"}, ignored paths left out of all but tracked.
    sizes maps each listed path to its byte size at sha, None when its blob is missing. siblings holds TypeScript files
    when the tree is a Next.js project (see is_nextjs) and PHP classes otherwise.

    check-overlay.py calls this too, so the paths a citation may name never come from inventory.json.
    """
    entries = tracked_entries(repo, sha)
    tracked = sorted(entries)
    files = [f for f in tracked if f not in ignored]
    sources = classify(files)
    sources["architecture_tests"] = architecture_tests(repo, files, entries, sources)
    code = [f for f in files if CODE_FILE.fullmatch(f) and not CONFIG_FILE.fullmatch(f.rsplit("/", 1)[-1]) and f not in sources["linters"] and f not in sources["framework_config"]]
    found = {"tracked": tracked, "sources": sources, "code": code, "siblings": siblings(repo, code, sha, entries)}
    found["sizes"] = {path: entries[path][1] for path in sorted(listed_paths(found))}
    return found


def listed_paths(found):
    """The paths the agent may read: every source and every sibling."""
    return {p for paths in found["sources"].values() for p in paths} | {p for paths in found["siblings"].values() for p in paths}


def differs_from(repo, sha, path):
    """True when the working-tree file at path is not a regular file with the bytes path has at sha.

    A symlink at path or at a folder above it counts as different, so the agent never reads through one.
    """
    here = repo
    for part in path.split("/"):
        here = os.path.join(here, part)
        if os.path.islink(here):
            return True
    shown = git(repo, "cat-file", "blob", f"{sha}:{path}")
    if shown.returncode != 0:
        raise Stop(f"{path} at {sha[:7]} {MISSING}")
    try:
        if not stat.S_ISREG(os.lstat(here).st_mode):
            return True
        with open(here, "rb") as handle:
            return handle.read() != shown.stdout
    except OSError:
        return True


EMPTY = {"tracked": [], "sources": {kind: [] for kind in SOURCE_KINDS}, "code": [], "siblings": {}, "sizes": {}}


def build(repo):
    """The inventory for repo. Raises Stop when the tree says not to read."""
    require_top_level(repo)
    head_proc = git(repo, "rev-parse", "--verify", "-q", "HEAD^{commit}")
    read_at = _text(head_proc).strip() or None
    if read_at is None:
        if any(name != ".git" for name in os.listdir(repo)):
            raise Stop("the branch has no commit, so there is nothing to read at a commit")
        found, ignored = EMPTY, set()
    else:
        committed = ignore_files_at(repo, read_at)
        require_same_ignore_files(repo, committed)
        ignored = ignored_paths(repo, read_at, committed)
        found = listing(repo, read_at, ignored)
        dirty = [path for path in sorted(listed_paths(found)) if differs_from(repo, read_at, path)]
        if dirty:
            raise Stop("these files differ from HEAD, and the checker reads the commit: " + ", ".join(dirty))
    sources = found["sources"]
    rule_sources = sources["instructions"] + sources["linters"] + [
        f for f in sources["docs"] if f.startswith("docs/") or "contributing" in f.lower()
    ]
    return {
        "result": "inventory" if found["code"] or rule_sources else "no-code",
        "read_at": read_at,
        "ignored": sorted(ignored & set(found["tracked"])),
        "sources": sources,
        "code_files": len(found["code"]),
        "siblings": found["siblings"],
        "sizes": found["sizes"],
        "commit_subjects": commit_subjects(repo, read_at) if read_at else [],
        "branches": branches(repo),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description="List what the discovery pass may read in a client's repo.")
    parser.add_argument("--policy", required=True, help="the JSON check-policy.py printed")
    parser.add_argument("--repo", required=True)
    args = parser.parse_args(argv)
    if not os.path.isdir(args.repo):
        parser.error(f"--repo is not a directory: {args.repo}")
    try:
        try:
            with open(args.policy, encoding="utf-8") as handle:
                policy = json.load(handle)
        except (OSError, ValueError) as error:
            raise Stop(f"cannot read the policy JSON: {error}")
        if not isinstance(policy, dict) or policy.get("result") != "continue":
            raise Stop("the policy check did not say continue")
        result = build(args.repo)
    except Stop as stop:
        print(json.dumps({"result": "stop", "reason": str(stop)}, indent=2))
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
