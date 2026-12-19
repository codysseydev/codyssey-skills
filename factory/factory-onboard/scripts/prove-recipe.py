#!/usr/bin/env python3
"""Prove a repository's .factory/recipe.yml from a clean state.

Usage: python3 prove-recipe.py REPO [--rev REV] [--base REV] [--out FILE] [--gates-out FILE] [--keep-going]
                               [--timeout SECONDS] [--keep-copy] [--workdir DIR]

Clones REPO (a local git repository, or a linked worktree of one) into a temp directory, so
vendor/, .env and untracked files are gone, and checks out REV (default HEAD) there. Runs setup
steps in order (stops at the first failure), then every check in order (stops at the first
failure unless --keep-going), and always runs teardown. Prints JSON evidence and writes it to
--out. Exit code 0 only when every step passed; 1 when a step failed; 2 on bad input or an
error before any step. Exit code 128 plus the signal number when SIGTERM, SIGINT or SIGHUP stopped it.

Every step and every git command runs in its own session (its own process group). On a timeout the
whole group gets SIGTERM, then SIGKILL after TERM_GRACE_S seconds, and the script waits until the
group is gone, so no child keeps writing into the clone. SIGTERM, SIGINT and SIGHUP stop the
running child the same way, skip the remaining setup and checks, still run the teardown steps (each
with the normal timeout), remove the clone and exit without printing evidence or writing --out or
--gates-out. One signal does not bound the teardown: each teardown step may run up to --timeout. A
second such signal while teardown runs stops the teardown's process group and goes straight to
removing the clone. The exit code names the first signal. SIGKILL of the script itself cannot be
handled: it leaves the running step and the clone behind, and because steps run in their own
session they no longer die with the script.

A step that exits 0 may leave a child running in its group (a server started in setup is used by
later checks), so a group is not stopped when its step ends. After teardown, and before the clone is
removed, every setup, check and teardown group still alive is stopped: SIGTERM, then SIGKILL after
TERM_GRACE_S. This also happens with --keep-copy. It is cleanup only and does not change the result
or the exit code. stopped_after_teardown in the evidence lists those steps as "<phase>:<name>", and
is absent when no group was stopped. A child that calls setsid itself leaves the group and is not stopped.

Right after the clone, REPO's refs/remotes/origin/* are copied into it, so origin/main in the
clone is REPO's origin/main (a check like `git diff origin/main` then works). When REV is already
on origin/main (the proof after a merge), origin/main in the clone is moved back to REV's first
parent, so a diff against it is the change REV brought and not an empty diff. The evidence then
has base_moved_to, the sha it moved to. --base REV sets origin/main in the clone to REV instead, for
a proof after a rebase merge, where the commit before the PR is more than one commit back.

--rev REV       the commit to prove, resolved in REPO. evidence.head is the full sha it resolved to.
--base REV      resolved in REPO to a full sha, which becomes origin/main in the clone (evidence.base_moved_to),
                whether or not --rev is on origin/main. The first-parent rule is not used. Exit 2 when REV
                does not resolve or is not in the clone.
--workdir DIR   parent folder for the temp clone (created if missing). Use it when TMPDIR is
                not writable. The environment is not changed.
--gates-out FILE  write {"head_sha", "gates"} in the dashboard evidence shape: one row per setup
                step, check and teardown step, each with exactly gate, command, exit_code,
                result. Checks use their recipe name as the gate. A check that did not run
                (setup failed, or an earlier check failed without --keep-going) has result
                "not_exercised" and exit_code -1. The file is NOT written when the proof errors
                before any step (bad recipe, clone failure), so a missing file never reads as
                evidence.

The recipe is a fixed, restricted YAML shape (see parse_recipe). Anything else is an error.
"""
import argparse, datetime, json, os, re, shutil, signal, subprocess, sys, tempfile, time

SECTIONS = ("setup", "checks", "teardown")
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*$")
TAIL_LINES = 40
TAIL_CHARS = 4000
TERM_GRACE_S = 5  # seconds between SIGTERM and SIGKILL of a step's process group
KILL_WAIT_S = 5   # seconds to wait for the group to disappear after SIGKILL
POLL_S = 0.1      # how often a running child is checked for a timeout or a stop signal

# The number of the first SIGTERM or SIGINT received, and how many have arrived. The handler only
# records them: raising from a handler could land in the middle of the clone removal and leave the
# clone behind. Setup, checks and git stop at the first signal, teardown at the second.
_stop_signal = None
_stop_count = 0
STOP_SIGNALS = (signal.SIGTERM, signal.SIGINT, signal.SIGHUP)


class RecipeError(Exception):
    pass


def _value(raw, lineno):
    raw = raw.strip()
    if not raw:
        raise RecipeError(f"line {lineno}: empty value")
    if raw[0] in "'\"":
        q = raw[0]
        if len(raw) < 2 or raw[-1] != q:
            raise RecipeError(f"line {lineno}: unterminated {q} quote")
        inner = raw[1:-1]
        if q == '"':
            inner = inner.replace('\\"', '"').replace("\\\\", "\\")
        else:
            inner = inner.replace("''", "'")
        if not inner.strip():
            raise RecipeError(f"line {lineno}: empty value")
        return inner
    if raw[0] in "|>[{&*!":
        raise RecipeError(f"line {lineno}: only plain or quoted one-line values are allowed, got {raw[:20]!r}")
    return raw


def parse_recipe(text):
    """Parse exactly this shape and nothing else:

    version: 1
    setup:
      - name: <id>
        run: <one-line shell command>
    checks: ...
    teardown: ...

    Blank lines and full-line # comments are ignored. Sections may be empty (`setup: []`).
    Returns {"version": 1, "setup": [...], "checks": [...], "teardown": [...]} where each
    step is {"name", "run"}.
    """
    recipe = {"version": None, "setup": [], "checks": [], "teardown": []}
    seen = set()
    section = None
    step = None  # the dict being filled; needs a run before the next item or section
    step_line = 0

    def close_step():
        if step is not None and "run" not in step:
            raise RecipeError(f"line {step_line}: step {step['name']!r} has no run")

    for n, line in enumerate(text.splitlines(), 1):
        if "\t" in line:
            raise RecipeError(f"line {n}: tabs are not allowed, indent with spaces")
        body = line.strip()
        if not body or body.startswith("#"):
            continue
        indent = len(line) - len(line.lstrip(" "))
        if indent == 0:
            close_step()
            step = None
            m = re.match(r"^([a-z]+):\s*(.*)$", line)
            if not m:
                raise RecipeError(f"line {n}: expected 'version: 1' or a section header, got {body!r}")
            key, rest = m.group(1), m.group(2)
            if key == "version":
                if recipe["version"] is not None:
                    raise RecipeError(f"line {n}: version given twice")
                if rest != "1":
                    raise RecipeError(f"line {n}: version must be 1, got {rest!r}")
                recipe["version"] = 1
                section = None
            elif key in SECTIONS:
                if key in seen:
                    raise RecipeError(f"line {n}: section {key!r} given twice")
                seen.add(key)
                section = key
                if rest not in ("", "[]"):
                    raise RecipeError(f"line {n}: after '{key}:' put steps on the next lines, or [] for none")
                if rest == "[]":
                    section = None
            else:
                raise RecipeError(f"line {n}: unknown key {key!r} (allowed: version, {', '.join(SECTIONS)})")
            continue
        if section is None:
            raise RecipeError(f"line {n}: indented line outside a section: {body!r}")
        m = re.match(r"^  - name:\s*(.*)$", line)
        if m:
            close_step()
            name = _value(m.group(1), n)
            if not NAME_RE.match(name):
                raise RecipeError(f"line {n}: step name {name!r} must match {NAME_RE.pattern}")
            if any(s["name"] == name for s in recipe[section]):
                raise RecipeError(f"line {n}: duplicate step name {name!r} in {section}")
            step = {"name": name}
            step_line = n
            recipe[section].append(step)
            continue
        m = re.match(r"^    run:\s*(.*)$", line)
        if m:
            if step is None:
                raise RecipeError(f"line {n}: 'run:' before any '- name:'")
            if "run" in step:
                raise RecipeError(f"line {n}: step {step['name']!r} has two run lines")
            step["run"] = _value(m.group(1), n)
            continue
        raise RecipeError(f"line {n}: unexpected line {body!r}; a step is '  - name: <id>' then '    run: <command>'")
    close_step()
    if recipe["version"] is None:
        raise RecipeError("missing 'version: 1'")
    if not recipe["checks"]:
        raise RecipeError("the recipe needs at least one check")
    return recipe


def tail(text):
    lines = text.splitlines()[-TAIL_LINES:]
    out = "\n".join(lines)
    return out[-TAIL_CHARS:]


def _group_alive(pgid):
    try:
        os.killpg(pgid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _signal_group(pgid, signum):
    try:
        os.killpg(pgid, signum)
    except (ProcessLookupError, PermissionError):
        pass


def _wait_group_gone(pgid, until):
    while _group_alive(pgid) and time.monotonic() < until:
        time.sleep(0.02)


def _stop_groups(groups):
    """Stop the still-live process groups in one batch and return their labels, in order.

    groups is a list of (label, pgid). All live groups get SIGTERM, then the survivors get SIGKILL
    after TERM_GRACE_S, then the call waits up to KILL_WAIT_S, so N groups do not cost N graces.
    """
    live = [(label, pgid) for label, pgid in groups if _group_alive(pgid)]
    for _, pgid in live:
        _signal_group(pgid, signal.SIGTERM)
    until = time.monotonic() + TERM_GRACE_S
    for _, pgid in live:
        _wait_group_gone(pgid, until)
    survivors = [pgid for _, pgid in live if _group_alive(pgid)]
    for pgid in survivors:
        _signal_group(pgid, signal.SIGKILL)
    until = time.monotonic() + KILL_WAIT_S
    for pgid in survivors:
        _wait_group_gone(pgid, until)
    return [label for label, _ in live]


def _run_group(args, shell, cwd, timeout, stop_at=1, pgids=None):
    """Run args in its own session and return (CompletedProcess, timed_out).

    The child is its own process group leader. When timeout seconds pass, or the stop_at-th SIGTERM,
    SIGINT or SIGHUP reaches this script, the whole group gets SIGTERM and then SIGKILL after
    TERM_GRACE_S. The call returns only when no process of the group is left. A timed-out child has
    exit code 124 and a child stopped because of a script signal has 128 plus that signal's number.
    A child that dies from a signal on its own keeps the negative returncode Popen reports.
    When pgids is a list, the group's id is appended to it if the group is still alive on return.
    """
    if _stop_count >= stop_at:
        return subprocess.CompletedProcess(args, 128 + _stop_signal, "", ""), False
    proc = subprocess.Popen(args, shell=shell, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            text=True, errors="replace", start_new_session=True)
    pgid = proc.pid
    start = time.monotonic()
    term_at = kill_at = None
    timed_out = False
    out = err = None
    while True:
        try:
            out, err = proc.communicate(timeout=POLL_S)
            break
        except subprocess.TimeoutExpired as e:
            partial = (e.stdout, e.stderr)
        now = time.monotonic()
        if term_at is None:
            if _stop_count >= stop_at or (timeout is not None and now - start >= timeout):
                timed_out = _stop_count < stop_at
                term_at = now
                _signal_group(pgid, signal.SIGTERM)
        elif kill_at is None:
            if now - term_at >= TERM_GRACE_S:
                kill_at = now
                _signal_group(pgid, signal.SIGKILL)
        elif now - kill_at >= KILL_WAIT_S:
            # Something outside the group still holds the output pipes. Stop waiting for them.
            proc.kill()
            proc.wait()
            out, err = (x.decode("utf-8", "replace") if isinstance(x, bytes) else (x or "") for x in partial)
            break
    if term_at is not None:
        # The leader is reaped. Members that outlived it get the same two-step stop, so nothing is
        # left writing into the folder the caller is about to remove.
        if kill_at is None:
            _wait_group_gone(pgid, term_at + TERM_GRACE_S)
            if _group_alive(pgid):
                kill_at = time.monotonic()
                _signal_group(pgid, signal.SIGKILL)
        if _group_alive(pgid):
            _wait_group_gone(pgid, (kill_at or time.monotonic()) + KILL_WAIT_S)
    if timed_out:
        code = 124
    elif term_at is not None and _stop_count >= stop_at:
        code = 128 + _stop_signal
    else:
        code = proc.returncode
    if pgids is not None and _group_alive(pgid):
        pgids.append(pgid)
    return subprocess.CompletedProcess(args, code, out or "", err or ""), timed_out


def run_step(kind, step, cwd, timeout, groups=None):
    start = time.monotonic()
    pgids = []
    p, timed_out = _run_group(step["run"], True, cwd, timeout, stop_at=2 if kind == "teardown" else 1, pgids=pgids)
    if groups is not None:
        groups.extend((f"{kind}:{step['name']}", pgid) for pgid in pgids)
    code, out = p.returncode, (p.stdout or "") + (p.stderr or "")
    if timed_out:
        out += f"\n[timed out after {timeout}s]"
    return {"phase": kind, "name": step["name"], "command": step["run"], "exit_code": code,
            "passed": code == 0, "duration_s": round(time.monotonic() - start, 2), "output_tail": tail(out)}


def git(*args, cwd=None):
    return _run_group(["git", *args], False, cwd, None)[0]


def gate_row(gate, command, exit_code, result):
    return {"gate": gate[:100], "command": command[:1000], "exit_code": exit_code, "result": result}


def build_gates(recipe, steps):
    """Dashboard evidence rows, in recipe order. Checks that did not run are not_exercised."""
    done = {(s["phase"], s["name"]): s for s in steps}
    rows = []
    for phase in SECTIONS:
        for step in recipe[phase]:
            r = done.get((phase, step["name"]))
            if phase == "checks":
                name = step["name"]
                if r is None:
                    rows.append(gate_row(name, step["run"], -1, "not_exercised"))
                else:
                    rows.append(gate_row(name, r["command"], r["exit_code"], "pass" if r["passed"] else "fail"))
            elif r is not None:
                rows.append(gate_row(f"{phase}:{step['name']}", r["command"], r["exit_code"],
                                     "pass" if r["passed"] else "fail"))
    return rows


def move_base_to_first_parent(copy, head):
    """If head is already on origin/main, point origin/main at head's first parent. Returns that sha or None."""
    if git("merge-base", "--is-ancestor", head, "refs/remotes/origin/main", cwd=copy).returncode != 0:
        return None
    parent = git("rev-parse", "--verify", "--quiet", head + "^1", cwd=copy)
    if parent.returncode != 0:
        return None
    sha = parent.stdout.strip()
    git("update-ref", "refs/remotes/origin/main", sha, cwd=copy)
    return sha


def prove(repo, keep_going=False, timeout=1800, keep_copy=False, rev="HEAD", workdir=None, base=None):
    repo = os.path.abspath(repo)
    evidence = {"repo": repo, "rev": rev, "head": None, "clean": False,
                "started": datetime.datetime.now().isoformat(timespec="seconds"),
                "workdir": None, "steps": [], "passed": False, "error": None}
    recipe_path = os.path.join(repo, ".factory", "recipe.yml")
    head = git("rev-parse", "--verify", "--quiet", rev + "^{commit}", cwd=repo)
    if head.returncode != 0:
        why = head.stderr.strip() or f"{rev!r} does not name a commit"
        evidence["error"] = f"{repo} is not a git repository with a commit {rev!r}: {why}"
        return evidence
    evidence["head"] = head.stdout.strip()
    base_sha = None
    if base is not None:
        resolved = git("rev-parse", "--verify", "--quiet", base + "^{commit}", cwd=repo)
        if resolved.returncode != 0:
            why = resolved.stderr.strip() or f"{base!r} does not name a commit"
            evidence["error"] = f"{repo} has no commit {base!r} for --base: {why}"
            return evidence
        base_sha = resolved.stdout.strip()
    parent = os.path.abspath(workdir) if workdir else os.environ.get("TMPDIR") or "/tmp"
    try:
        if workdir:
            os.makedirs(parent, exist_ok=True)
        else:
            parent = tempfile.gettempdir()
        tmp = tempfile.mkdtemp(prefix="prove-recipe-", dir=parent)
    except OSError as e:
        evidence["workdir"] = parent
        evidence["error"] = (f"cannot create a temp folder in {parent}: {e}. "
                             "Pass --workdir DIR with a writable folder.")
        return evidence
    evidence["workdir"] = parent
    copy = os.path.join(tmp, "clean")
    groups = []  # (phase:name, pgid) of every recipe step whose group was still alive when it returned
    try:
        clone = git("clone", "--quiet", "--no-hardlinks", repo, copy)
        if clone.returncode != 0:
            evidence["error"] = f"git clone failed: {clone.stderr.strip()}"
            return evidence
        # Make origin/<branch> in the clone mean what it means in the source repo.
        refs = git("fetch", "--quiet", "--no-tags", repo, "+refs/remotes/origin/*:refs/remotes/origin/*", cwd=copy)
        if refs.returncode != 0:
            evidence["error"] = f"copying remote-tracking refs into the clone failed: {refs.stderr.strip()}"
            return evidence
        if base_sha:
            if git("cat-file", "-e", base_sha + "^{commit}", cwd=copy).returncode != 0:
                evidence["error"] = f"--base {base} ({base_sha}) is not present in the clone"
                return evidence
            git("update-ref", "refs/remotes/origin/main", base_sha, cwd=copy)
            moved = base_sha
        else:
            moved = move_base_to_first_parent(copy, evidence["head"])
        if moved:
            evidence["base_moved_to"] = moved
        co = git("checkout", "--quiet", evidence["head"], cwd=copy)
        if co.returncode != 0:
            # The commit may not be reachable from a branch or tag (for example a detached HEAD).
            git("fetch", "--quiet", repo, evidence["head"], cwd=copy)
            co = git("checkout", "--quiet", evidence["head"], cwd=copy)
        if co.returncode != 0:
            evidence["error"] = f"checkout of {rev} ({evidence['head']}) failed: {co.stderr.strip()}"
            return evidence
        evidence["clean"] = True
        evidence["copy"] = copy
        recipe_file = os.path.join(copy, ".factory", "recipe.yml")
        try:
            with open(recipe_file, encoding="utf-8") as f:
                recipe = parse_recipe(f.read())
        except FileNotFoundError:
            at = "HEAD" if rev == "HEAD" else f"{rev} ({evidence['head'][:12]})"
            evidence["error"] = f".factory/recipe.yml is not committed at {at}" + (
                " (it exists in the working tree but is not committed)"
                if os.path.exists(recipe_path) and rev == "HEAD" else "")
            return evidence
        except RecipeError as e:
            evidence["error"] = f"recipe.yml: {e}"
            return evidence

        ok = True
        for step in recipe["setup"]:
            if _stop_count >= 1:
                break
            r = run_step("setup", step, copy, timeout, groups)
            evidence["steps"].append(r)
            if not r["passed"]:
                ok = False
                break
        if ok:
            for step in recipe["checks"]:
                if _stop_count >= 1:
                    break
                r = run_step("checks", step, copy, timeout, groups)
                evidence["steps"].append(r)
                if not r["passed"]:
                    ok = False
                    if not keep_going:
                        break
        for step in recipe["teardown"]:
            if _stop_count >= 2:
                break
            r = run_step("teardown", step, copy, timeout, groups)
            evidence["steps"].append(r)
            if not r["passed"]:
                ok = False
        if _stop_count >= 1:
            ok = False
        evidence["passed"] = ok
        evidence["_gates"] = build_gates(recipe, evidence["steps"])
        return evidence
    finally:
        stopped = _stop_groups(groups)
        if stopped:
            evidence["stopped_after_teardown"] = stopped
        if keep_copy:
            evidence["kept_copy"] = copy
        else:
            shutil.rmtree(tmp, ignore_errors=True)
            evidence.pop("copy", None)


def _on_stop_signal(signum, frame):
    global _stop_signal, _stop_count
    _stop_count += 1
    if _stop_signal is None:
        _stop_signal = signum


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("repo", help="path to a local git repository")
    ap.add_argument("--rev", default="HEAD", help="commit to prove, resolved in REPO (default HEAD)")
    ap.add_argument("--base", help="set origin/main in the clone to this commit, resolved in REPO, instead of the "
                    "first-parent rule; for a proof after a rebase merge")
    ap.add_argument("--out", help="write the JSON evidence to this file")
    ap.add_argument("--gates-out", help="write {head_sha, gates} in the dashboard shape to this file; "
                    "not written when the proof errors before any step")
    ap.add_argument("--workdir", help="parent folder for the temp clone (created if missing); "
                    "use when TMPDIR is not writable")
    ap.add_argument("--keep-going", action="store_true", help="run every check even after one fails")
    ap.add_argument("--timeout", type=int, default=1800, help="seconds allowed per step (default 1800)")
    ap.add_argument("--keep-copy", action="store_true", help="leave the clean copy on disk for debugging")
    args = ap.parse_args(argv)
    if not os.path.isdir(args.repo):
        print(f"error: {args.repo} is not a directory", file=sys.stderr)
        return 2
    global _stop_signal, _stop_count
    _stop_signal = None
    _stop_count = 0
    previous = {n: signal.signal(n, _on_stop_signal) for n in STOP_SIGNALS}
    try:
        evidence = prove(args.repo, args.keep_going, args.timeout, args.keep_copy, args.rev, args.workdir, args.base)
    finally:
        for n, handler in previous.items():
            signal.signal(n, handler)
    if _stop_signal is not None:
        # prove() has stopped the running child, run the teardown and removed the clone. A half-run
        # proof is not evidence.
        print(f"stopped by {signal.Signals(_stop_signal).name}: no evidence written", file=sys.stderr)
        return 128 + _stop_signal
    gates = evidence.pop("_gates", None)
    text = json.dumps(evidence, indent=2)
    print(text)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(text + "\n")
    if args.gates_out and gates and evidence["steps"]:
        with open(args.gates_out, "w", encoding="utf-8") as f:
            json.dump({"head_sha": evidence["head"], "gates": gates}, f, indent=2)
            f.write("\n")
    if evidence["error"] and not evidence["steps"]:
        return 2
    return 0 if evidence["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
