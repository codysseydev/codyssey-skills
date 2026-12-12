import importlib.util, json, os, subprocess, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "scripts", "prove-recipe.py")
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


def make_repo(recipe, untracked=True):
    d = tempfile.mkdtemp()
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
        out = os.path.join(tempfile.mkdtemp(), "ev.json")
        e = dict(os.environ, **(env or {}))
        p = subprocess.run([sys.executable, SCRIPT, repo, "--out", out, *extra], capture_output=True,
                           text=True, env=e)
        with open(out) as f:
            return p.returncode, json.load(f), p

    def gates(self, repo, *extra):
        gf = os.path.join(tempfile.mkdtemp(), "gates.json")
        code, ev, _ = self.run_script(repo, "--gates-out", gf, *extra)
        rows = None
        if os.path.exists(gf):
            with open(gf) as f:
                rows = json.load(f)
        return code, ev, rows

    def test_linked_worktree(self):
        repo = make_repo(GOOD)
        wt = os.path.join(tempfile.mkdtemp(), "wt")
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
        bad = os.path.join(tempfile.mkdtemp(), "missing")
        code, ev, p = self.run_script(repo, env={"TMPDIR": bad})
        self.assertNotIn("Traceback", p.stderr)
        self.assertIn(code, (0, 2))
        ok = os.path.join(tempfile.mkdtemp(), "nested", "work")
        code, ev, _ = self.run_script(repo, "--workdir", ok, env={"TMPDIR": bad})
        self.assertEqual(code, 0, ev)
        self.assertEqual(ev["workdir"], ok)
        self.assertEqual(os.listdir(ok), [])

    def test_workdir_is_not_creatable(self):
        blocker = os.path.join(tempfile.mkdtemp(), "file")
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


if __name__ == "__main__":
    unittest.main()
