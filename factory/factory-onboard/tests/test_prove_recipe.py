import importlib.util, json, os, shutil, signal, subprocess, sys, tempfile, time, unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "scripts", "prove-recipe.py")
# No background git maintenance in the test repositories, see tests/gitconfig.
os.environ["GIT_CONFIG_GLOBAL"] = os.path.join(HERE, "..", "..", "..", "tests", "gitconfig")
spec = importlib.util.spec_from_file_location("prove_recipe", SCRIPT)
pr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pr)

GOOD = """version: 1
# comment
setup:
  - name: install
    run: echo setup > setup.txt
checks:
  - name: has-setup
    run: test -f setup.txt
  - name: quoted
    run: "echo 'hi there'"
teardown:
  - name: done
    run: echo teardown
"""


def make_tmp():
    d = tempfile.mkdtemp(prefix="prove-recipe-test-")
    unittest.addModuleCleanup(shutil.rmtree, d, True)
    return d


def remove_file(path):
    try:
        os.remove(path)
    except FileNotFoundError:
        pass


def make_repo(recipe, untracked=True):
    d = make_tmp()
    run = lambda *a: subprocess.run(a, cwd=d, check=True, capture_output=True)
    run("git", "init", "-q", "-b", "main")
    run("git", "config", "user.email", "t@example.com")
    run("git", "config", "user.name", "t")
    os.makedirs(os.path.join(d, ".factory"))
    with open(os.path.join(d, ".factory", "recipe.yml"), "w") as f:
        f.write(recipe)
    run("git", "add", "-A")
    run("git", "commit", "-q", "-m", "init")
    if untracked:
        with open(os.path.join(d, "untracked.txt"), "w") as f:
            f.write("x")
    return d


class ParserTest(unittest.TestCase):
    def test_good(self):
        r = pr.parse_recipe(GOOD)
        self.assertEqual([s["name"] for s in r["setup"]], ["install"])
        self.assertEqual(r["checks"][1]["run"], "echo 'hi there'")
        self.assertEqual(r["teardown"][0]["run"], "echo teardown")

    def test_empty_sections(self):
        r = pr.parse_recipe("version: 1\nsetup: []\nchecks:\n  - name: a\n    run: true\nteardown: []\n")
        self.assertEqual(r["setup"], [])

    def assertBad(self, text, fragment):
        with self.assertRaises(pr.RecipeError) as c:
            pr.parse_recipe(text)
        self.assertIn(fragment, str(c.exception))

    def test_errors(self):
        c = "checks:\n  - name: a\n    run: true\n"
        self.assertBad(c, "missing 'version: 1'")
        self.assertBad("version: 2\n" + c, "version must be 1")
        self.assertBad("version: 1\nsteps:\n", "unknown key")
        self.assertBad("version: 1\nchecks:\n  - name: a\n", "no run")
        self.assertBad("version: 1\nchecks:\n  - name: a\n    run: |\n      x\n", "plain or quoted")
        self.assertBad("version: 1\nchecks:\n  - name: a\n    run: true\n  - name: a\n    run: true\n", "duplicate")
        self.assertBad("version: 1\nchecks:\n  - name: a b\n    run: true\n", "must match")
        self.assertBad("version: 1\nchecks:\n  - name: a\n    run: true\n    env: x\n", "unexpected line")
        self.assertBad("version: 1\nchecks:\n\t- name: a\n", "tabs")
        self.assertBad("version: 1\nsetup: []\n", "at least one check")


class ProveTest(unittest.TestCase):
    def run_script(self, repo, *extra):
        out = os.path.join(repo, "..", os.path.basename(repo) + ".json")
        self.addCleanup(remove_file, out)
        p = subprocess.run([sys.executable, SCRIPT, repo, "--out", out, *extra], capture_output=True, text=True)
        with open(out) as f:
            return p.returncode, json.load(f)

    def test_pass_uses_clean_copy(self):
        repo = make_repo(GOOD)
        code, ev = self.run_script(repo)
        self.assertEqual(code, 0, ev)
        self.assertTrue(ev["passed"] and ev["clean"])
        self.assertEqual([s["phase"] for s in ev["steps"]], ["setup", "checks", "checks", "teardown"])
        self.assertEqual(len(ev["head"]), 40)
        self.assertNotIn("stopped_after_teardown", ev)

    def test_untracked_file_not_in_copy(self):
        recipe = "version: 1\nchecks:\n  - name: no-untracked\n    run: test ! -e untracked.txt\n"
        code, ev = self.run_script(make_repo(recipe))
        self.assertEqual(code, 0, ev)

    def test_setup_failure_stops_and_teardown_runs(self):
        recipe = ("version: 1\nsetup:\n  - name: bad\n    run: 'false'\nchecks:\n  - name: c\n    run: true\n"
                  "teardown:\n  - name: t\n    run: echo bye\n")
        code, ev = self.run_script(make_repo(recipe))
        self.assertEqual(code, 1)
        self.assertEqual([s["name"] for s in ev["steps"]], ["bad", "t"])

    def test_check_failure_stops_unless_keep_going(self):
        recipe = ("version: 1\nchecks:\n  - name: a\n    run: 'false'\n  - name: b\n    run: echo b\n"
                  "teardown:\n  - name: t\n    run: echo t\n")
        code, ev = self.run_script(make_repo(recipe))
        self.assertEqual((code, [s["name"] for s in ev["steps"]]), (1, ["a", "t"]))
        code, ev = self.run_script(make_repo(recipe), "--keep-going")
        self.assertEqual((code, [s["name"] for s in ev["steps"]]), (1, ["a", "b", "t"]))
        self.assertIn("b", ev["steps"][1]["output_tail"])

    def test_uncommitted_recipe_is_refused(self):
        repo = make_repo(GOOD)
        subprocess.run(["git", "rm", "-q", "-r", ".factory"], cwd=repo, check=True)
        subprocess.run(["git", "commit", "-q", "-m", "rm"], cwd=repo, check=True)
        os.makedirs(os.path.join(repo, ".factory"))
        with open(os.path.join(repo, ".factory", "recipe.yml"), "w") as f:
            f.write(GOOD)
        code, ev = self.run_script(repo)
        self.assertEqual(code, 2)
        self.assertIn("not committed", ev["error"])

    def test_bad_recipe_exit_2(self):
        code, ev = self.run_script(make_repo("version: 1\nbogus: x\n"))
        self.assertEqual(code, 2)
        self.assertIn("unknown key", ev["error"])


def commit_recipe(repo, recipe, msg):
    with open(os.path.join(repo, ".factory", "recipe.yml"), "w") as f:
        f.write(recipe)
    subprocess.run(["git", "commit", "-q", "-am", msg], cwd=repo, check=True, capture_output=True)
    return subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo, check=True, capture_output=True,
                          text=True).stdout.strip()


class ProveOptionsTest(unittest.TestCase):
    def run_script(self, repo, *extra, env=None):
        out = os.path.join(make_tmp(), "ev.json")
        e = dict(os.environ, **(env or {}))
        p = subprocess.run([sys.executable, SCRIPT, repo, "--out", out, *extra], capture_output=True,
                           text=True, env=e)
        with open(out) as f:
            return p.returncode, json.load(f), p

    def gates(self, repo, *extra):
        gf = os.path.join(make_tmp(), "gates.json")
        code, ev, _ = self.run_script(repo, "--gates-out", gf, *extra)
        rows = None
        if os.path.exists(gf):
            with open(gf) as f:
                rows = json.load(f)
        return code, ev, rows

    def test_linked_worktree(self):
        repo = make_repo(GOOD)
        wt = os.path.join(make_tmp(), "wt")
        subprocess.run(["git", "worktree", "add", "-q", "-b", "feat", wt], cwd=repo, check=True,
                       capture_output=True)
        sha = commit_recipe(wt, GOOD + "# changed\n", "on feat")
        code, ev, _ = self.run_script(wt)
        self.assertEqual(code, 0, ev)
        self.assertEqual(ev["head"], sha)

    def test_rev_older_commit(self):
        old = "version: 1\nchecks:\n  - name: old\n    run: test -f .factory/recipe.yml\n"
        repo = make_repo(old)
        old_sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo, check=True, capture_output=True,
                                 text=True).stdout.strip()
        commit_recipe(repo, "version: 1\nchecks:\n  - name: new\n    run: 'false'\n", "break")
        code, ev, _ = self.run_script(repo, "--rev", old_sha)
        self.assertEqual(code, 0, ev)
        self.assertEqual(ev["head"], old_sha)
        self.assertEqual(ev["rev"], old_sha)
        self.assertEqual([s["name"] for s in ev["steps"]], ["old"])
        code, ev, _ = self.run_script(repo)
        self.assertEqual(code, 1)
        self.assertEqual(ev["rev"], "HEAD")

    def test_rev_detached_commit_not_on_a_branch(self):
        repo = make_repo(GOOD)
        subprocess.run(["git", "checkout", "-q", "--detach"], cwd=repo, check=True, capture_output=True)
        sha = commit_recipe(repo, GOOD + "# detached\n", "detached")
        code, ev, _ = self.run_script(repo)
        self.assertEqual(code, 0, ev)
        self.assertEqual(ev["head"], sha)

    def test_origin_refs_copied_into_clone(self):
        repo = make_repo(GOOD)
        first = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo, check=True, capture_output=True,
                               text=True).stdout.strip()
        commit_recipe(repo, GOOD + "# two\n", "two")
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", first], cwd=repo, check=True)
        recipe = ("version: 1\nchecks:\n  - name: origin\n    run: test \"$(git rev-parse origin/main)\" = "
                  + first + "\n")
        # The recipe must be committed for the clone to see it.
        commit_recipe(repo, recipe, "recipe")
        code, ev, _ = self.run_script(repo)
        self.assertEqual(code, 0, ev)

    def test_rev_already_on_origin_main_diffs_against_first_parent(self):
        recipe = ("version: 1\nchecks:\n  - name: pr-diff\n"
                  "    run: test \"$(git diff --name-only origin/main...HEAD)\" = pr-change.txt\n")
        repo = make_repo(recipe, untracked=False)
        with open(os.path.join(repo, "pr-change.txt"), "w") as f:
            f.write("x")
        subprocess.run(["git", "add", "pr-change.txt"], cwd=repo, check=True, capture_output=True)
        subprocess.run(["git", "commit", "-q", "-m", "squash merge"], cwd=repo, check=True, capture_output=True)
        merge = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo, check=True, capture_output=True,
                               text=True).stdout.strip()
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", merge], cwd=repo, check=True)
        code, ev, _ = self.run_script(repo, "--rev", merge)
        self.assertEqual(code, 0, ev)
        self.assertTrue(ev["steps"][0]["passed"])

    def commit_file(self, repo, name):
        with open(os.path.join(repo, name), "w") as f:
            f.write("x")
        subprocess.run(["git", "add", name], cwd=repo, check=True, capture_output=True)
        subprocess.run(["git", "commit", "-q", "-m", name], cwd=repo, check=True, capture_output=True)
        return self.sha(repo, "HEAD")

    def sha(self, repo, rev):
        return subprocess.run(["git", "rev-parse", rev], cwd=repo, check=True, capture_output=True,
                              text=True).stdout.strip()

    def only_changes(self, name):
        return ("version: 1\nchecks:\n  - name: diff\n"
                "    run: test \"$(git diff --name-only origin/main...HEAD)\" = " + name + "\n")

    def test_rev_two_parent_merge_diffs_against_first_parent(self):
        repo = make_repo(self.only_changes("pr-change.txt"), untracked=False)
        git = lambda *a: subprocess.run(["git", *a], cwd=repo, check=True, capture_output=True)
        git("checkout", "-q", "-b", "pr")
        self.commit_file(repo, "pr-change.txt")
        git("checkout", "-q", "main")
        before = self.commit_file(repo, "main-change.txt")
        git("merge", "--no-ff", "-q", "-m", "merge pr", "pr")
        merge = self.sha(repo, "HEAD")
        git("update-ref", "refs/remotes/origin/main", merge)
        code, ev, _ = self.run_script(repo, "--rev", merge)
        self.assertEqual(code, 0, ev)
        self.assertEqual(ev["base_moved_to"], before)

    def test_rev_first_parent_of_merge_diffs_against_its_own_parent(self):
        repo = make_repo(self.only_changes("parent-change.txt"), untracked=False)
        parent = self.commit_file(repo, "parent-change.txt")
        merge = self.commit_file(repo, "pr-change.txt")
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", merge], cwd=repo, check=True)
        code, ev, _ = self.run_script(repo, "--rev", parent)
        self.assertEqual(code, 0, ev)
        self.assertEqual(ev["base_moved_to"], self.sha(repo, parent + "^1"))

    def test_rev_ahead_of_origin_main_keeps_origin_main(self):
        repo = make_repo(self.only_changes("pr-change.txt"), untracked=False)
        base = self.sha(repo, "HEAD")
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", base], cwd=repo, check=True)
        head = self.commit_file(repo, "pr-change.txt")
        code, ev, _ = self.run_script(repo, "--rev", head)
        self.assertEqual(code, 0, ev)
        self.assertNotIn("base_moved_to", ev)

    def test_root_commit_on_origin_main_is_left_alone(self):
        repo = make_repo("version: 1\nchecks:\n  - name: base\n    run: test -n \"$(git rev-parse origin/main)\"\n",
                         untracked=False)
        root = self.sha(repo, "HEAD")
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", root], cwd=repo, check=True)
        code, ev, _ = self.run_script(repo, "--rev", root)
        self.assertEqual(code, 0, ev)
        self.assertNotIn("base_moved_to", ev)

    def test_base_sets_origin_main_for_a_rebase_merge(self):
        recipe = ("version: 1\nchecks:\n  - name: pr-diff\n"
                  "    run: test \"$(git diff --name-only origin/main...HEAD | sort | tr '\\n' ' ')\" "
                  "= \"p1.txt p2.txt p3.txt \"\n")
        repo = make_repo(recipe, untracked=False)
        base = self.sha(repo, "HEAD")
        for name in ("p1.txt", "p2.txt"):
            self.commit_file(repo, name)
        tip = self.commit_file(repo, "p3.txt")
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", tip], cwd=repo, check=True)
        code, ev, _ = self.run_script(repo, "--rev", tip)
        self.assertEqual(code, 1, ev)
        code, ev, _ = self.run_script(repo, "--rev", tip, "--base", base)
        self.assertEqual(code, 0, ev)
        self.assertEqual(ev["base_moved_to"], base)

    def test_base_wins_over_first_parent_rule_when_rev_is_ahead_of_origin_main(self):
        repo = make_repo("version: 1\nchecks:\n  - name: base\n    run: test -n \"$(git rev-parse origin/main)\"\n",
                         untracked=False)
        base = self.sha(repo, "HEAD")
        older = self.commit_file(repo, "older.txt")
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", older], cwd=repo, check=True)
        head = self.commit_file(repo, "ahead.txt")
        code, ev, _ = self.run_script(repo, "--rev", head, "--base", base)
        self.assertEqual(code, 0, ev)
        self.assertEqual(ev["base_moved_to"], base)

    def test_base_that_does_not_resolve_exit_2(self):
        code, ev, _ = self.run_script(make_repo(GOOD), "--base", "no-such-base")
        self.assertEqual(code, 2)
        self.assertIn("no-such-base", ev["error"])

    def test_no_remote_refs_still_passes(self):
        code, ev, _ = self.run_script(make_repo(GOOD))
        self.assertEqual(code, 0, ev)
        self.assertIsNone(ev["error"])

    def test_bad_rev_exit_2(self):
        code, ev, _ = self.run_script(make_repo(GOOD), "--rev", "no-such-rev")
        self.assertEqual(code, 2)
        self.assertIn("no-such-rev", ev["error"])

    def test_missing_recipe_at_older_rev(self):
        repo = make_repo(GOOD)
        subprocess.run(["git", "commit", "-q", "--allow-empty", "-m", "two"], cwd=repo, check=True)
        subprocess.run(["git", "rm", "-q", "-r", ".factory"], cwd=repo, check=True)
        subprocess.run(["git", "commit", "-q", "-m", "rm"], cwd=repo, check=True)
        code, ev, _ = self.run_script(repo, "--rev", "HEAD~1")
        self.assertEqual(code, 0, ev)
        code, ev, _ = self.run_script(repo, "--rev", "HEAD")
        self.assertEqual(code, 2)
        self.assertIn("not committed at HEAD", ev["error"])
        subprocess.run(["git", "checkout", "-q", "HEAD~2"], cwd=repo, check=True, capture_output=True)

    def test_no_usable_temp_folder_is_error_evidence(self):
        # Python falls back to /tmp when TMPDIR is bad, so simulate "no candidate works" in process.
        repo = make_repo(GOOD)

        def none_usable():
            raise FileNotFoundError(2, "No usable temporary directory found in ['/x']")

        orig = pr.tempfile.gettempdir
        pr.tempfile.gettempdir = none_usable
        try:
            ev = pr.prove(repo)
        finally:
            pr.tempfile.gettempdir = orig
        self.assertIn("--workdir", ev["error"])
        self.assertIn("No usable temporary directory", ev["error"])
        self.assertEqual(ev["steps"], [])
        self.assertFalse(ev["passed"])

    def test_bad_tmpdir_env_does_not_crash_and_workdir_is_used(self):
        repo = make_repo(GOOD)
        bad = os.path.join(make_tmp(), "missing")
        code, ev, p = self.run_script(repo, env={"TMPDIR": bad})
        self.assertNotIn("Traceback", p.stderr)
        self.assertIn(code, (0, 2))
        ok = os.path.join(make_tmp(), "nested", "work")
        code, ev, _ = self.run_script(repo, "--workdir", ok, env={"TMPDIR": bad})
        self.assertEqual(code, 0, ev)
        self.assertEqual(ev["workdir"], ok)
        self.assertEqual(os.listdir(ok), [])

    def test_workdir_is_not_creatable(self):
        blocker = os.path.join(make_tmp(), "file")
        open(blocker, "w").close()
        code, ev, p = self.run_script(make_repo(GOOD), "--workdir", os.path.join(blocker, "sub"))
        self.assertEqual(code, 2)
        self.assertIn("cannot create a temp folder", ev["error"])
        self.assertNotIn("Traceback", p.stderr)

    def test_gates_shape_and_names(self):
        code, ev, g = self.gates(make_repo(GOOD))
        self.assertEqual(code, 0, ev)
        self.assertEqual(g["head_sha"], ev["head"])
        for row in g["gates"]:
            self.assertEqual(sorted(row), ["command", "exit_code", "gate", "result"])
        self.assertEqual([r["gate"] for r in g["gates"]], ["setup:install", "has-setup", "quoted", "teardown:done"])
        self.assertTrue(all(r["result"] == "pass" and r["exit_code"] == 0 for r in g["gates"]))
        self.assertEqual(g["gates"][2]["command"], "echo 'hi there'")

    def test_gates_setup_failure_marks_checks_not_exercised(self):
        recipe = ("version: 1\nsetup:\n  - name: bad\n    run: 'exit 3'\nchecks:\n  - name: a\n    run: true\n"
                  "  - name: b\n    run: true\nteardown:\n  - name: t\n    run: echo bye\n")
        code, ev, g = self.gates(make_repo(recipe))
        self.assertEqual(code, 1)
        rows = {r["gate"]: r for r in g["gates"]}
        self.assertEqual([r["gate"] for r in g["gates"]], ["setup:bad", "a", "b", "teardown:t"])
        self.assertEqual((rows["setup:bad"]["result"], rows["setup:bad"]["exit_code"]), ("fail", 3))
        for n in ("a", "b"):
            self.assertEqual((rows[n]["result"], rows[n]["exit_code"]), ("not_exercised", -1))
        self.assertEqual(rows["teardown:t"]["result"], "pass")

    def test_gates_stop_at_first_failing_check(self):
        recipe = ("version: 1\nchecks:\n  - name: a\n    run: 'exit 7'\n  - name: b\n    run: true\n")
        code, _, g = self.gates(make_repo(recipe))
        self.assertEqual(code, 1)
        self.assertEqual([(r["gate"], r["result"], r["exit_code"]) for r in g["gates"]],
                         [("a", "fail", 7), ("b", "not_exercised", -1)])
        code, _, g = self.gates(make_repo(recipe), "--keep-going")
        self.assertEqual([(r["gate"], r["result"]) for r in g["gates"]], [("a", "fail"), ("b", "pass")])

    def test_gates_timeout_is_fail(self):
        recipe = "version: 1\nchecks:\n  - name: slow\n    run: sleep 5\n"
        code, _, g = self.gates(make_repo(recipe), "--timeout", "1")
        self.assertEqual(code, 1)
        self.assertEqual((g["gates"][0]["result"], g["gates"][0]["exit_code"]), ("fail", 124))

    def test_gates_truncate_long_fields(self):
        recipe = "version: 1\nchecks:\n  - name: " + "n" * 150 + "\n    run: echo " + "x" * 1500 + "\n"
        _, _, g = self.gates(make_repo(recipe))
        self.assertEqual(len(g["gates"][0]["gate"]), 100)
        self.assertEqual(len(g["gates"][0]["command"]), 1000)

    def test_no_gates_file_on_error(self):
        code, ev, g = self.gates(make_repo("version: 1\nbogus: x\n"))
        self.assertEqual(code, 2)
        self.assertIsNone(g)
        code, ev, g = self.gates(make_repo(GOOD), "--rev", "nope")
        self.assertEqual(code, 2)
        self.assertIsNone(g)


def command_of(pid):
    """The command line of a process, or "" when there is none."""
    p = subprocess.run(["ps", "-o", "command=", "-p", str(pid)], capture_output=True, text=True)
    return p.stdout.strip()


def is_alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def wait_for(path, seconds=30):
    """Wait for a marker file to hold a line. Waits on the file, not on the clock."""
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            with open(path) as f:
                text = f.read()
            if text.endswith("\n"):
                return text.strip()
        except FileNotFoundError:
            pass
        time.sleep(0.05)
    raise AssertionError(f"{path} was not written within {seconds}s")


class StepProcessTest(unittest.TestCase):
    """Tests that start a recipe step which leaves a background `sleep` behind.

    The step writes the pid of its `sleep` to a marker file. Every pid is killed in a cleanup, also
    when an assertion fails, and only when its command line still names the sleep we started.
    """

    def start_script(self, sleep_seconds, ignore_term=False):
        d = make_tmp()
        script = os.path.join(d, "step.sh")
        marker = os.path.join(d, "pid")
        with open(script, "w") as f:
            f.write(("trap '' TERM\n" if ignore_term else "") + f"sleep {sleep_seconds} &\necho $! > \"$1\"\nwait\n")
        self.addCleanup(self.kill_sleeper, marker, f"sleep {sleep_seconds}")
        return d, f"sh {script} {marker}", marker

    def kill_sleeper(self, marker, command):
        try:
            with open(marker) as f:
                pid = int(f.read().strip())
        except (FileNotFoundError, ValueError):
            return
        if command in command_of(pid):
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass

    def recipe(self, run):
        return f"version: 1\nchecks:\n  - name: step\n    run: {run}\n"


class TimeoutGroupTest(StepProcessTest):
    def test_timeout_group_kills_the_steps_background_child(self):
        _, run, marker = self.start_script(4711)
        repo = make_repo(self.recipe(run))
        out = os.path.join(make_tmp(), "ev.json")
        p = subprocess.run([sys.executable, SCRIPT, repo, "--out", out, "--timeout", "3"], capture_output=True, text=True)
        self.assertEqual(p.returncode, 1, p.stderr)
        pid = int(wait_for(marker))
        self.assertFalse(is_alive(pid), f"the step's child {pid} ({command_of(pid)!r}) outlived the timed-out step")

    def test_timeout_group_escalates_to_sigkill_when_the_step_ignores_sigterm(self):
        _, run, marker = self.start_script(4712, ignore_term=True)
        repo = make_repo(self.recipe(run))
        with mock.patch.object(pr, "TERM_GRACE_S", 0.3):
            r = pr.run_step("checks", {"name": "step", "run": run}, repo, 3)
        self.assertEqual(r["exit_code"], 124)
        self.assertIn("timed out", r["output_tail"])
        pid = int(wait_for(marker))
        self.assertFalse(is_alive(pid), f"the step's child {pid} ({command_of(pid)!r}) ignored SIGTERM and was left running")


class SignalTest(StepProcessTest):
    SLEEPS = {signal.SIGTERM: 4713, signal.SIGINT: 4714, signal.SIGHUP: 4718}

    def stop_script_with(self, signum):
        _, run, marker = self.start_script(self.SLEEPS[signum])
        repo = make_repo(self.recipe(run))
        work = make_tmp()
        outs = [os.path.join(make_tmp(), "ev.json"), os.path.join(make_tmp(), "gates.json")]
        proc = subprocess.Popen([sys.executable, SCRIPT, repo, "--workdir", work, "--out", outs[0],
                                 "--gates-out", outs[1]], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.addCleanup(lambda: proc.poll() is None and proc.kill())
        self.addCleanup(proc.communicate)
        pid = int(wait_for(marker))
        self.assertEqual(len(os.listdir(work)), 1, "the clone folder should exist while the step runs")
        proc.send_signal(signum)
        code = self.wait_exit(proc)
        for path in outs:
            self.assertFalse(os.path.exists(path), f"{os.path.basename(path)} was written after {signum.name}")
        return code, work, pid

    def test_signal_sigterm_removes_the_clone_and_stops_the_step(self):
        code, work, pid = self.stop_script_with(signal.SIGTERM)
        self.assertEqual(os.listdir(work), [], "the prove-recipe-* clone was left behind after SIGTERM")
        self.assertFalse(is_alive(pid), f"the step's child {pid} was left running after SIGTERM")
        self.assertEqual(code, 128 + signal.SIGTERM)

    def test_signal_sigint_removes_the_clone_and_stops_the_step(self):
        code, work, pid = self.stop_script_with(signal.SIGINT)
        self.assertEqual(os.listdir(work), [], "the prove-recipe-* clone was left behind after SIGINT")
        self.assertFalse(is_alive(pid), f"the step's child {pid} was left running after SIGINT")
        self.assertEqual(code, 128 + signal.SIGINT)

    def start_marker_script(self, text):
        """A step that writes one line to a marker file and exits."""
        d = make_tmp()
        script = os.path.join(d, "marker.sh")
        marker = os.path.join(d, "marker")
        with open(script, "w") as f:
            f.write(f"echo {text} > {marker}\n")
        return f"sh {script}", marker

    def start_prove(self, recipe):
        repo = make_repo(recipe)
        work = make_tmp()
        proc = subprocess.Popen([sys.executable, SCRIPT, repo, "--workdir", work], stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True)
        self.addCleanup(lambda: proc.poll() is None and proc.kill())
        self.addCleanup(proc.communicate)
        return proc, work

    def wait_exit(self, proc):
        try:
            return proc.wait(timeout=60)
        except subprocess.TimeoutExpired:
            self.fail("prove-recipe.py did not exit after the signal")

    def test_signal_teardown_still_runs_and_later_checks_do_not(self):
        _, run, marker = self.start_script(4715)
        later, later_marker = self.start_marker_script("later check ran")
        down, down_marker = self.start_marker_script("teardown ran")
        recipe = ("version: 1\nchecks:\n  - name: step\n    run: " + run + "\n  - name: later\n    run: " + later
                  + "\nteardown:\n  - name: down\n    run: " + down + "\n")
        proc, work = self.start_prove(recipe)
        pid = int(wait_for(marker))
        proc.send_signal(signal.SIGTERM)
        code = self.wait_exit(proc)
        self.assertTrue(os.path.exists(down_marker), "teardown did not run after SIGTERM")
        self.assertFalse(os.path.exists(later_marker), "a check after the interrupted one ran")
        self.assertFalse(is_alive(pid))
        self.assertEqual(os.listdir(work), [], "the prove-recipe-* clone was left behind")
        self.assertEqual(code, 128 + signal.SIGTERM)

    def test_signal_second_signal_stops_a_slow_teardown_and_still_removes_the_clone(self):
        _, run, marker = self.start_script(4716)
        _, down_run, down_marker = self.start_script(4717)
        recipe = ("version: 1\nchecks:\n  - name: step\n    run: " + run
                  + "\nteardown:\n  - name: down\n    run: " + down_run + "\n")
        proc, work = self.start_prove(recipe)
        wait_for(marker)
        proc.send_signal(signal.SIGTERM)
        down_pid = int(wait_for(down_marker))
        self.assertTrue(is_alive(down_pid), "the slow teardown should still be running after the first signal")
        proc.send_signal(signal.SIGINT)
        code = self.wait_exit(proc)
        self.assertFalse(is_alive(down_pid), f"the teardown child {down_pid} was left running after the second signal")
        self.assertEqual(os.listdir(work), [], "the prove-recipe-* clone was left behind")
        self.assertEqual(code, 128 + signal.SIGTERM, "the exit code names the first signal")

    def test_signal_sighup_removes_the_clone_and_stops_the_step(self):
        code, work, pid = self.stop_script_with(signal.SIGHUP)
        self.assertEqual(os.listdir(work), [], "the prove-recipe-* clone was left behind after SIGHUP")
        self.assertFalse(is_alive(pid), f"the step's child {pid} was left running after SIGHUP")
        self.assertEqual(code, 128 + signal.SIGHUP)

    def test_signal_during_setup_skips_the_rest_and_still_runs_teardown(self):
        _, run, marker = self.start_script(4719)
        check, check_marker = self.start_marker_script("check ran")
        down, down_marker = self.start_marker_script("teardown ran")
        recipe = ("version: 1\nsetup:\n  - name: up\n    run: " + run + "\nchecks:\n  - name: later\n    run: "
                  + check + "\nteardown:\n  - name: down\n    run: " + down + "\n")
        proc, work = self.start_prove(recipe)
        pid = int(wait_for(marker))
        proc.send_signal(signal.SIGTERM)
        code = self.wait_exit(proc)
        self.assertFalse(os.path.exists(check_marker), "a check ran after the signal hit setup")
        self.assertTrue(os.path.exists(down_marker), "teardown did not run after SIGTERM during setup")
        self.assertFalse(is_alive(pid), f"the setup child {pid} was left running")
        self.assertEqual(os.listdir(work), [], "the prove-recipe-* clone was left behind")
        self.assertEqual(code, 128 + signal.SIGTERM)


class DetachedChildTest(StepProcessTest):
    def prove_with_detached_child(self, sleep, *extra):
        """Prove a recipe whose setup starts `sleep N` detached and exits 0. Returns (code, ev, pid, work)."""
        d = make_tmp()
        script = os.path.join(d, "up.sh")
        marker = os.path.join(d, "pid")
        with open(script, "w") as f:
            f.write(f"{sleep} >/dev/null 2>&1 &\necho $! > \"{marker}\"\n")
        self.addCleanup(self.kill_sleeper, marker, sleep)
        recipe = ("version: 1\nsetup:\n  - name: up\n    run: sh " + script + "\nchecks:\n  - name: alive\n"
                  "    run: kill -0 \"$(cat " + marker + ")\"\nteardown: []\n")
        repo = make_repo(recipe)
        work = make_tmp()
        out = os.path.join(make_tmp(), "ev.json")
        p = subprocess.run([sys.executable, SCRIPT, repo, "--workdir", work, "--out", out, *extra],
                           capture_output=True, text=True, timeout=120)
        with open(out) as f:
            ev = json.load(f)
        return p, ev, int(wait_for(marker)), work

    def assert_gone(self, pid, sleep):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline and is_alive(pid) and sleep in command_of(pid):
            time.sleep(0.1)
        self.assertFalse(is_alive(pid) and sleep in command_of(pid),
                         f"the setup child {pid} ({command_of(pid)!r}) outlived the proof")

    def test_detached_child_of_a_passing_step_is_stopped_after_teardown(self):
        p, ev, pid, work = self.prove_with_detached_child("sleep 4999")
        self.assertEqual(p.returncode, 0, p.stderr)
        steps = {s["name"]: s for s in ev["steps"]}
        self.assertEqual(steps["up"]["exit_code"], 0, "the setup step should end by itself, not by timeout")
        self.assertTrue(steps["up"]["passed"])
        self.assertTrue(steps["alive"]["passed"], "the setup child should still run while the checks run")
        self.assertEqual(ev["stopped_after_teardown"], ["setup:up"])
        self.assertEqual(os.listdir(work), [], "the prove-recipe-* clone was left behind")
        self.assert_gone(pid, "sleep 4999")

    def test_detached_child_is_stopped_with_keep_copy(self):
        p, ev, pid, work = self.prove_with_detached_child("sleep 4998", "--keep-copy")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertTrue(ev["kept_copy"])
        self.assert_gone(pid, "sleep 4998")


if __name__ == "__main__":
    unittest.main()
