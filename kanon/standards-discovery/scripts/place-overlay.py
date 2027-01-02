#!/usr/bin/env python3
"""Place the checked report and overlay where the AI policy record allows.

  place-overlay.py place --record <file> --model <id> --work <dir> --repo <client repo>
                         [--tool claude-code] [--branch <name> --subject <text>]
  place-overlay.py load  --record <file> --model <id> --work <dir> --repo <client repo> [--tool claude-code]

Both re-run the `read-code` policy check on the record and the overlay check on the work folder,
and stop on any blocking field or problem without writing anything.

place, commit_ai_files yes: needs --branch and --subject (exit 2 without them), in the client's own style. One commit on a new branch of the client repo. Its parent is the `Read at`
  commit of the checked report, and it is built with git plumbing on a temporary index, so the owner's
  checkout keeps its index, branch, HEAD and uncommitted files, and no hook runs. The commit holds
  .ai/kanon.yml, .ai/rules/project/*.md and .ai/standards-report.md. A symlink, file or gitlink where
  .ai, its folders or a target sits at `Read at` stops the run.
place, commit_ai_files no: writes nothing under the repo, .git included. The files stay in the work folder.
  --branch and --subject are optional here. The `next` line holds the `load` command with absolute paths.
load, commit_ai_files no: copies .ai/kanon.yml and .ai/rules/project/ into the working tree and adds
  two lines to info/exclude, so git status stays empty. Stops when a target path is committed at HEAD.

One JSON object on stdout. Exit 0 on success, 1 on `stop`, a failed git command or a file error, 2 for bad usage.
Stdlib only.
"""
import argparse
import importlib.util
import json
import os
import re
import shlex
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = os.path.dirname(HERE)
OVERLAY = ".ai/kanon.yml"
RULES_DIR = ".ai/rules/project"
REPORT_IN_WORK, REPORT_IN_REPO = "standards-report.md", ".ai/standards-report.md"
EXCLUDE_LINES = ["/.ai/kanon.yml", "/.ai/rules/project/"]


class GitError(Exception):
    pass


def _sibling(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_").removesuffix(".py"), os.path.join(HERE, name))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


inventory = _sibling("inventory.py")


def git(cwd, *args, check=True, index=None, input=None):
    """inventory.git, raising GitError on a failed command unless check is False."""
    done = inventory.git(cwd, *args, index=index, input=input)
    if check and done.returncode != 0:
        raise GitError(f"git {args[0]} failed: " + done.stderr.decode("utf-8", "replace").strip())
    return done


def text_of(done):
    return done.stdout.decode("utf-8", "replace").strip()


def emit(result, code):
    print(json.dumps(result, indent=2))
    return code


def stop(**fields):
    return emit({"result": "stop", **fields}, 1)


def files_to_place(work):
    """[(path in the repo, path in the work folder)]: the overlay, each prose rule file, the report."""
    files = [(OVERLAY, os.path.join(work, OVERLAY))]
    rules = os.path.join(work, RULES_DIR)
    for name in sorted(os.listdir(rules)) if os.path.isdir(rules) else []:
        if name.endswith(".md"):
            files.append((f"{RULES_DIR}/{name}", os.path.join(rules, name)))
    files.append((REPORT_IN_REPO, os.path.join(work, REPORT_IN_WORK)))
    return files


def read_bytes(path):
    with open(path, "rb") as handle:
        return handle.read()


# ---------- place ----------

FOLDERS = (".ai", ".ai/rules", RULES_DIR)


def mode_at(repo, sha, path):
    """The git mode of path in the tree of sha, or None when it is absent."""
    listed = git(repo, "ls-tree", "-z", "--full-tree", sha, "--", path).stdout.decode("utf-8", "replace")
    for entry in listed.split("\0"):
        meta, _, name = entry.partition("\t")
        if name == path:
            return meta.split()[0]
    return None


def in_the_way_at(repo, sha, files):
    """Why the files cannot be added to the tree of sha without --replace, or None.

    The folders on the way must be absent or folders, and each file absent or a regular file.
    """
    kinds = {"120000": "symlink", "160000": "gitlink", "040000": "folder"}
    for path in FOLDERS:
        mode = mode_at(repo, sha, path)
        if mode not in (None, "040000"):
            return f"{path} is a {kinds.get(mode, 'file')} at {sha[:7]}, not a folder"
    for rel, _ in files:
        mode = mode_at(repo, sha, rel)
        if mode not in (None, "100644", "100755"):
            return f"{rel} is a {kinds.get(mode, 'file of mode ' + mode)} at {sha[:7]}, not a regular file"
    return None


# The keys a person sets and discovery never writes, in the order they are written back.
OWNER_KEYS = ("runtime", "database", "small_tables", "kanon_sha")


def kept_keys(repo, read_at, work_bytes):
    """(lines to append, None), or (None, reason to stop).

    Discovery never writes the owner's keys, so a rerun must not delete those the committed overlay at read_at holds.
    Both files are read with the overlay checker's own parser, so a quoted value counts.
    """
    overlay = _sibling("check-overlay.py")
    try:
        work = overlay.parse_kanon_yml(work_bytes.decode("utf-8", "replace"))
    except ValueError:
        return b"", None  # the overlay check has already refused a work file it cannot read
    missing = [key for key in OWNER_KEYS if work.get(key) is None]
    if not missing:
        return b"", None
    shown = git(repo, "cat-file", "blob", f"{read_at}:{OVERLAY}", check=False)
    if shown.returncode != 0:
        return b"", None
    try:
        committed = overlay.parse_kanon_yml(shown.stdout.decode("utf-8", "replace"))
    except ValueError as error:
        held = [key for key in missing if re.search(rb"^" + key.encode(), shown.stdout, re.M)]
        if not held:
            return b"", None  # an unreadable file with none of these lines loses nothing: place it as main does
        return None, f"the committed {OVERLAY} at {read_at[:7]} cannot be read, so its {' and '.join(held)} cannot be kept: {error}"
    lines = []
    for key in missing:
        value = committed.get(key)
        if not value:
            continue
        if key == "runtime" and value not in overlay.RUNTIMES:
            return None, f"the committed {OVERLAY} at {read_at[:7]} has runtime {value!r}, which is not a runtime value; fix it before a rerun"
        if key == "small_tables":
            # Quoted, because a name such as on, 2fa_codes or a$b cannot stand bare; a table name holds no quote.
            lines += ["small_tables:"] + [f"  - '{name}'" for name in value]
        elif key == "kanon_sha":
            # Quoted, because a sha can start with a digit, which the parser refuses bare, or look like a number.
            lines.append(f"{key}: '{value}'")
        else:
            lines.append(f"{key}: {value}")
    return "".join(line + "\n" for line in lines).encode(), None


def placed_bytes(repo, read_at, rel, src):
    data = read_bytes(src)
    if rel != OVERLAY:
        return data
    lines, _ = kept_keys(repo, read_at, data)
    return data + (b"" if not lines or data.endswith(b"\n") or not data else b"\n") + (lines or b"")


def place_on_branch(repo, work, branch, subject, read_at):
    """One commit on a new branch, parent read_at, made with plumbing on a temporary index.

    Nothing touches the owner's index, working tree or HEAD, and no hook runs.
    """
    files = files_to_place(work)
    exists = git(repo, "rev-parse", "--verify", "-q", f"refs/heads/{branch}", check=False).returncode == 0
    if exists:
        same = all(
            (shown := git(repo, "cat-file", "blob", f"refs/heads/{branch}:{rel}", check=False)).returncode == 0
            and shown.stdout == placed_bytes(repo, read_at, rel, src)
            for rel, src in files
        )
        if same:
            return emit({"result": "already-placed", "branch": branch}, 0)
        return stop(reason=f"branch {branch} exists with other content; pass --branch to use another name")
    blocked = in_the_way_at(repo, read_at, files)
    if blocked:
        return stop(reason=blocked)
    _, unreadable = kept_keys(repo, read_at, read_bytes(files[0][1]))
    if unreadable:
        return stop(reason=unreadable)
    with tempfile.TemporaryDirectory(prefix="standards-discovery-") as scratch:
        index = os.path.join(scratch, "index")
        git(repo, "read-tree", read_at, index=index)
        for rel, src in files:
            blob = text_of(git(repo, "hash-object", "-w", "--no-filters", "--stdin", input=placed_bytes(repo, read_at, rel, src)))
            git(repo, "update-index", "--add", "--cacheinfo", f"100644,{blob},{rel}", index=index)
        tree = text_of(git(repo, "write-tree", index=index))
        listed = git(repo, "diff-tree", "-r", "-z", "--no-renames", "--name-only", read_at, tree, index=index)
    changed = {p for p in listed.stdout.decode("utf-8", "replace").split("\0") if p}
    extra = changed - {rel for rel, _ in files}
    if extra:
        return stop(reason="the new tree differs from Read at in other paths than the placed files: " + ", ".join(sorted(extra)))
    sha = text_of(git(repo, "commit-tree", "--no-gpg-sign", tree, "-p", read_at, "-m", subject))
    git(repo, "update-ref", f"refs/heads/{branch}", sha, "")
    return emit(
        {
            "result": "placed", "branch": branch, "commit": sha, "parent": read_at, "files": [rel for rel, _ in files],
            "next": "ask the owner, then push the branch and open the pull request",
        },
        0,
    )


# ---------- load ----------

def _in_the_way(repo, rel):
    """True when rel, or a folder above it inside the repo, is a symlink, or a folder above it is not a folder."""
    path, parts = repo, rel.split("/")
    for depth, part in enumerate(parts, start=1):
        path = os.path.join(path, part)
        if os.path.islink(path) or (depth < len(parts) and os.path.lexists(path) and not os.path.isdir(path)):
            return True
    return False


def load_into_tree(repo, work):
    files = [(rel, src) for rel, src in files_to_place(work) if rel != REPORT_IN_REPO]
    head = git(repo, "rev-parse", "--verify", "-q", "HEAD^{commit}", check=False)
    listed = git(repo, "ls-tree", "-r", "-z", "--name-only", "--full-tree", "HEAD", "--", OVERLAY, RULES_DIR) if head.returncode == 0 else None
    tracked = [p for p in text_of(listed).split("\0") if p] if listed else []
    if tracked:
        return stop(reason="committed at HEAD, so loading would show as a change: " + ", ".join(tracked))
    blocked = [rel for rel, _ in files if _in_the_way(repo, rel)]
    if blocked:
        return stop(reason="a symlink or a file is in the way: " + ", ".join(blocked))
    differ = [
        rel for rel, src in files
        if os.path.lexists(os.path.join(repo, rel)) and (
            not os.path.isfile(os.path.join(repo, rel)) or read_bytes(os.path.join(repo, rel)) != read_bytes(src)
        )
    ]
    if differ:
        return stop(reason="already in the working tree with other content, so loading would overwrite it: " + ", ".join(differ))
    exclude = text_of(git(repo, "rev-parse", "--git-path", "info/exclude"))
    exclude = exclude if os.path.isabs(exclude) else os.path.join(repo, exclude)
    linked = [path for path in (os.path.dirname(exclude), exclude) if os.path.islink(path)]
    if linked:
        return stop(reason="a symlink is in the way of info/exclude, so loading could write outside the repo: " + ", ".join(linked))
    existing = open(exclude, encoding="utf-8").read() if os.path.exists(exclude) else ""
    missing = [line for line in EXCLUDE_LINES if line not in existing.splitlines()]
    if missing:
        os.makedirs(os.path.dirname(exclude), exist_ok=True)
        with open(exclude, "a", encoding="utf-8") as handle:
            handle.write(("\n" if existing and not existing.endswith("\n") else "") + "".join(line + "\n" for line in missing))
    for rel, src in files:
        target = os.path.join(repo, rel)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        shutil.copyfile(src, target)
    return emit({"result": "loaded", "exclude": exclude, "files": [rel for rel, _ in files]}, 0)


# ---------- the command ----------

def main(argv=None):
    parser = argparse.ArgumentParser(description="Place the checked report and overlay where the AI policy record allows.")
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("place", "load"):
        sub = commands.add_parser(name)
        sub.add_argument("--record", required=True, help="the policy record")
        sub.add_argument("--model", required=True)
        sub.add_argument("--tool", default="claude-code")
        sub.add_argument("--work", required=True)
        sub.add_argument("--repo", required=True)
        sub.add_argument("--kanon-root")
        if name == "place":
            sub.add_argument("--branch", help="the new branch's name, in the client's style; required when the record says commit_ai_files: yes")
            sub.add_argument("--subject", help="the commit subject, in the client's style; required when the record says commit_ai_files: yes")
    args = parser.parse_args(argv)
    for flag in ("work", "repo"):
        if not os.path.isdir(getattr(args, flag)):
            parser.error(f"--{flag} is not a directory: {getattr(args, flag)}")
    if args.command == "place" and args.branch and inventory.git(args.repo, "check-ref-format", f"refs/heads/{args.branch}").returncode != 0:
        parser.error(f"--branch is not a valid branch name: {args.branch}")

    try:
        return run(args)
    except (GitError, OSError) as error:
        return emit({"result": "error", "reason": str(error)}, 1)


def run(args):
    policy, overlay = _sibling("check-policy.py"), _sibling("check-overlay.py")
    try:
        with open(os.path.expanduser(args.record), encoding="utf-8") as handle:
            raw = policy.parse_frontmatter(handle.read())
    except FileNotFoundError:
        return stop(blocking=[{"field": "record", "reason": "missing"}])
    except (OSError, ValueError) as error:
        return stop(blocking=[{"field": "record", "reason": f"unreadable: {error}"}])
    blocking = policy.check(raw, "read-code", {"tool": args.tool, "model": args.model})
    if blocking:
        return stop(blocking=blocking)
    commit_ai_files = policy.FIELDS["commit_ai_files"][0](raw["commit_ai_files"])

    root = args.kanon_root or overlay.default_kanon_root(SKILL)
    if root is None:
        print("no kanon/catalog/families.json found: pass --kanon-root", file=sys.stderr)
        return 2
    problem = overlay.root_problem(root, args.work, args.repo) if args.kanon_root else None
    if problem:
        print(problem, file=sys.stderr)
        return 2
    try:
        inventory.require_top_level(args.repo)
    except inventory.Stop as error:
        return stop(reason=str(error))
    problems, read_at = overlay.check_work(args.work, args.repo, root)
    if problems:
        return stop(problems=problems)

    if args.command == "place":
        if commit_ai_files == "no":
            words = [
                "python3", os.path.join(HERE, "place-overlay.py"), "load", "--record", os.path.abspath(os.path.expanduser(args.record)),
                "--model", args.model, "--work", os.path.abspath(args.work), "--repo", os.path.abspath(args.repo),
            ]
            if args.tool != "claude-code":
                words += ["--tool", args.tool]
            if args.kanon_root:
                words += ["--kanon-root", os.path.abspath(args.kanon_root)]
            cmd = shlex.join(words)
            return emit(
                {
                    "result": "kept-in-brain", "work": args.work,
                    "next": f"nothing was written under the repo. To use the overlay locally, run: {cmd}",
                },
                0,
            )
        missing = [flag for flag, value in (("--branch", args.branch), ("--subject", args.subject)) if not value]
        if missing:
            print(
                f"the record says commit_ai_files: yes, so place needs {' and '.join(missing)}, in the client's own style "
                "(read the subjects and branches in inventory.json)", file=sys.stderr,
            )
            return 2
        return place_on_branch(args.repo, args.work, args.branch, args.subject, read_at)
    if commit_ai_files != "no":
        return stop(reason="the record says commit_ai_files: yes, so the overlay goes to a branch with `place`, not into the working tree")
    return load_into_tree(args.repo, args.work)


if __name__ == "__main__":
    sys.exit(main())
