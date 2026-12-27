import contextlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

import fixture_support  # noqa: F401  puts git itself on PATH, before GIT_ENV copies the environment

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "scripts", "check-policy.py")
RECORDS = os.path.join(HERE, "fixtures", "records")
spec = importlib.util.spec_from_file_location("check_policy", SCRIPT)
cp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cp)

CTX = {"tool": "claude-code", "model": "claude-opus-5-5"}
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

# sys.addaudithook cannot be removed, so one hook stays installed and records only while a
# test turns it on around the code under test.
_recording = {"on": False, "paths": []}


def _record_opens(event, args):
    if _recording["on"] and event == "open" and isinstance(args[0], (str, bytes)):
        _recording["paths"].append(os.fsdecode(args[0]))


sys.addaudithook(_record_opens)


@contextlib.contextmanager
def opened_files():
    _recording["paths"] = []
    _recording["on"] = True
    try:
        yield _recording["paths"]
    finally:
        _recording["on"] = False


def under(paths, root):
    return sorted(os.path.relpath(p, root) for p in paths if p.startswith(root + os.sep))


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


def record(name):
    with open(os.path.join(RECORDS, name), encoding="utf-8") as handle:
        return cp.parse_frontmatter(handle.read())


def fields(blocking):
    return [b["field"] for b in blocking]


class TempDirs(unittest.TestCase):
    def tmp(self):
        path = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, path, True)
        return path

    def origin_repo(self, kanon_yml=None):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        put(repo, "README.md", "hello\n")
        if kanon_yml is not None:
            put(repo, ".ai/kanon.yml", kanon_yml)
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "init")
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
        return repo

    def plumbing_repo(self, root_entries):
        """A repo whose origin/main root tree is built by hand: [(mode, name, content | tree-entries | oid)]."""
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")

        def make(entries):
            lines = []
            for mode, name, payload in entries:
                if mode == "040000":
                    oid, kind = make(payload), "tree"
                elif mode == "160000":
                    oid, kind = "1" * 40, "commit"
                else:
                    blob = subprocess.run(
                        ["git", "hash-object", "-w", "--stdin"], cwd=repo, env=GIT_ENV, check=True,
                        input=payload.encode(), capture_output=True,
                    )
                    oid, kind = blob.stdout.decode().strip(), "blob"
                lines.append(f"{mode} {kind} {oid}\t{name}")
            made = subprocess.run(
                ["git", "mktree", "--missing"], cwd=repo, env=GIT_ENV, check=True,
                input="".join(line + "\n" for line in lines).encode(), capture_output=True,
            )
            return made.stdout.decode().strip()

        tree = make(root_entries)
        commit = git(repo, "commit-tree", tree, "-m", "x")
        git(repo, "update-ref", "refs/remotes/origin/main", commit)
        return repo


class RecordCheck(TempDirs):
    def test_missing_record_stops_on_record(self):
        out = io.StringIO()
        gone = os.path.join(self.tmp(), "nope.md")
        with contextlib.redirect_stdout(out):
            code = cp.main(["--record", gone, "--repo", self.tmp(), "--model", "claude-opus-5-5"])
        result = json.loads(out.getvalue())
        self.assertEqual(code, 1)
        self.assertEqual(result["blocking"], [{"field": "record", "reason": "missing"}])

    def test_forbidding_record_stops_and_names_the_field(self):
        blocking = cp.check(record("forbidding.md"), "read-code", CTX)
        self.assertEqual(fields(blocking), ["ai_allowed", "code_leaves_machine"])
        self.assertEqual(blocking[0]["reason"], "forbids read-code: no")

    def test_allowing_record_continues(self):
        self.assertEqual(cp.check(record("allowing.md"), "read-code", CTX), [])

    def test_incomplete_record_names_each_gap(self):
        blocking = cp.check(record("incomplete.md"), "read-code", CTX)
        self.assertEqual(fields(blocking), ["code_leaves_machine", "commit_ai_files", "retention"])
        self.assertTrue(blocking[0]["reason"].startswith("not an allowed value"))
        self.assertEqual(blocking[1]["reason"], "missing")
        self.assertEqual(blocking[2]["reason"], "missing")

    def test_each_fields_forbid_rule(self):
        base = {
            "ai_allowed": "yes",
            "tools": ["claude-code"],
            "models": ["claude-*"],
            "code_leaves_machine": "model-provider",
            "cloud_sessions": "yes",
            "commit_ai_files": "yes",
            "retention": "30d",
        }
        forbidding = {
            "ai_allowed": "no",
            "tools": ["gemini-cli"],
            "models": ["gpt"],
            "code_leaves_machine": "no",
            "cloud_sessions": "no",
            "commit_ai_files": "no",
            "retention": "none",
        }
        blocks = {
            "read-code": {"ai_allowed", "tools", "models", "code_leaves_machine"},
            "factory-run": {"ai_allowed", "tools", "models", "code_leaves_machine", "commit_ai_files"},
        }
        self.assertEqual(set(cp.FIELDS), set(base))
        self.assertEqual(set(cp.STEPS), set(blocks))
        for step in cp.STEPS:
            self.assertEqual(cp.check(base, step, CTX), [], step)
            for key in cp.FIELDS:
                got = fields(cp.check({**base, key: forbidding[key]}, step, CTX))
                self.assertEqual(got, [key] if key in blocks[step] else [], f"{step} {key}")

    def test_frontmatter_forms(self):
        parsed = cp.parse_frontmatter(
            "---\n# note\ntools: [a, 'b']\nmodels:\n  - c\n  - \"d\"\nai_allowed: TRUE\nretention: \"30d\"\n---\nbody: ignored\n"
        )
        self.assertEqual(parsed["tools"], ["a", "b"])
        self.assertEqual(parsed["models"], ["c", "d"])
        self.assertEqual(parsed["retention"], "30d")
        base = record("allowing.md")
        for yes in ("TRUE", "Yes", "true"):
            self.assertEqual(cp.check({**base, "ai_allowed": yes}, "read-code", CTX), [])
        for no in ("false", "No"):
            self.assertEqual(fields(cp.check({**base, "ai_allowed": no}, "read-code", CTX)), ["ai_allowed"])
        self.assertEqual(cp.check({**base, "tools": "claude-code"}, "read-code", CTX), [])
        for bad in (
            "---\nai_allowed: yes\nai_allowed: no\n---\n",
            "no frontmatter\n",
            "---\nnot a pair\n---\n",
            "---\nai_allowed: yes\n",
        ):
            with self.assertRaises(ValueError, msg=bad):
                cp.parse_frontmatter(bad)

    def test_model_prefix_match(self):
        base = record("allowing.md")

        def blocked(models, model="claude-opus-5-5"):
            ctx = {"tool": "claude-code", "model": model}
            return fields(cp.check({**base, "models": models}, "read-code", ctx))

        self.assertEqual(blocked(["claude-*"]), [])
        self.assertEqual(blocked(["claude-opus-*"]), [])
        self.assertEqual(blocked(["claude-opus-5-5"]), [])
        self.assertEqual(blocked(["claude-opus-5-5-*"]), ["models"])
        self.assertEqual(blocked(["claude"]), ["models"])
        self.assertEqual(blocked(["claude-opus"]), ["models"])
        self.assertEqual(blocked(["claude-sonnet-*"]), ["models"])
        self.assertEqual(blocked(["claude-o*"]), ["models"])
        self.assertEqual(blocked(["*"]), ["models"])
        self.assertEqual(blocked(["-*"]), ["models"])
        self.assertEqual(blocked(["claude-*-5"]), ["models"])
        self.assertEqual(blocked(["any"], "gpt-5"), [])
        self.assertEqual(blocked(["claude-*"], "gpt-5"), ["models"])
        self.assertEqual(blocked(["gpt-5", "claude-*"]), [])
        reason = cp.check({**base, "models": ["claude-o*"]}, "read-code", CTX)[0]["reason"]
        self.assertEqual(reason, "not an allowed value: claude-o*")

    def test_factory_run_blocks_on_commit_ai_files_no(self):
        allowing = record("allowing.md")
        self.assertEqual(cp.check(allowing, "read-code", CTX), [])
        blocking = cp.check(allowing, "factory-run", CTX)
        self.assertEqual(blocking, [{"field": "commit_ai_files", "reason": "forbids factory-run: no"}])


class ClientDetection(TempDirs):
    def test_no_file_and_no_entry_is_not_a_client(self):
        repo = self.origin_repo()
        self.assertEqual(cp.client_record({}, "o/r", repo), ("canon-first", None, [], None))

    def test_registry_wins_over_an_absent_file(self):
        repo = self.origin_repo()
        self.assertEqual(cp.client_record({"o/r": "/x.md"}, "o/r", repo), ("canon-first", "/x.md", [], None))

    def test_registry_names_match_without_regard_to_case(self):
        repo = self.origin_repo()
        self.assertEqual(cp.client_record({"Acme/Shop": "/x.md"}, "acme/shop", repo), ("canon-first", "/x.md", [], None))
        self.assertEqual(cp.client_record({"acme/shop": "/x.md"}, "Acme/Shop", repo), ("canon-first", "/x.md", [], None))

    def test_a_record_path_in_the_registry_expands_the_home_folder(self):
        repo = self.origin_repo()
        path = cp.client_record({"o/r": "~/x.md"}, "o/r", repo)[1]
        self.assertEqual(path, os.path.expanduser("~/x.md"))
        self.assertFalse(path.startswith("~"))

    def test_registry_keys_that_differ_only_in_case_stop_on_record(self):
        repo = self.origin_repo()
        registry = {"acme/shop": "/a.md", "Acme/Shop": "/b.md", "other/repo": "/c.md"}
        for name in ("acme/shop", "other/repo"):
            with self.subTest(name):
                mode, rec, blocking, _ = cp.client_record(registry, name, repo)
                self.assertEqual((rec, fields(blocking)), (None, ["record"]))
                self.assertIn("acme/shop", blocking[0]["reason"])
                self.assertIn("Acme/Shop", blocking[0]["reason"])

    def test_a_relative_record_path_in_the_registry_stops_on_record(self):
        repo = self.origin_repo()
        for path in ("rel/x.md", "x.md", "", "~nobody-here/x.md"):
            with self.subTest(path):
                rec, blocking = cp.client_record({"o/r": path}, "o/r", repo)[1:3]
                self.assertEqual((rec, fields(blocking)), (None, ["record"]))
                self.assertIn("relative path not allowed", blocking[0]["reason"])

    def test_a_relative_path_for_another_repo_does_not_stop_this_one(self):
        repo = self.origin_repo()
        self.assertEqual(cp.client_record({"other/repo": "x.md"}, "o/r", repo), ("canon-first", None, [], None))

    def test_project_first_without_ai_policy_or_entry_is_not_a_client(self):
        repo = self.origin_repo("mode: project-first\n")
        self.assertEqual(
            cp.client_record({"other/repo": "/x.md"}, "o/r", repo), ("project-first", None, [], None))

    def test_ai_policy_required_without_an_entry_stops_on_record(self):
        repo = self.origin_repo("ai_policy: required\n")
        mode, rec, blocking, policy = cp.client_record({"other/repo": "/x.md"}, "o/r", repo)
        self.assertEqual((mode, rec, policy), ("canon-first", None, "required"))
        self.assertEqual(blocking, [{"field": "record", "reason": "missing, no registry entry"}])

    def test_ai_policy_required_with_project_first_stops_on_record(self):
        repo = self.origin_repo("mode: project-first\nai_policy: required\n")
        mode, rec, blocking, policy = cp.client_record({}, "o/r", repo)
        self.assertEqual((mode, rec, policy, fields(blocking)), ("project-first", None, "required", ["record"]))

    def test_ai_policy_required_with_canon_first_is_a_client(self):
        repo = self.origin_repo("mode: canon-first\nai_policy: required\n")
        self.assertEqual(
            cp.client_record({}, "o/r", repo), ("canon-first", None, [{"field": "record", "reason": "missing, no registry entry"}], "required"))

    def test_a_registry_entry_wins_with_or_without_ai_policy(self):
        for text in ("mode: project-first\n", "ai_policy: required\n", "mode: project-first\nai_policy: required\n", ""):
            with self.subTest(text):
                repo = self.origin_repo(text)
                rec, blocking = cp.client_record({"o/r": "/x.md"}, "o/r", repo)[1:3]
                self.assertEqual((rec, blocking), ("/x.md", []))

    def test_a_bad_ai_policy_value_stops_on_ai_policy(self):
        for text in ("ai_policy: optional\n", "ai_policy: true\n", "ai_policy: Required\n", "ai_policy: yes\n"):
            with self.subTest(text):
                blocking = cp.client_record({"o/r": "/x.md"}, "o/r", self.origin_repo(text))[2]
                self.assertEqual(fields(blocking), ["ai_policy"])
                self.assertTrue(blocking[0]["reason"].startswith("not an allowed value"))

    def test_an_empty_ai_policy_stops_on_ai_policy(self):
        for text in ("ai_policy:\n", 'ai_policy: ""\n', "ai_policy: # nothing\n"):
            with self.subTest(text):
                blocking = cp.client_record({}, "o/r", self.origin_repo(text))[2]
                self.assertEqual(blocking, [{"field": "ai_policy", "reason": "empty"}])

    def test_ai_policy_given_twice_stops_on_ai_policy(self):
        for text in ("ai_policy: required\nai_policy: required\n", "ai_policy: required\nai_policy: optional\n"):
            with self.subTest(text):
                blocking = cp.client_record({}, "o/r", self.origin_repo(text))[2]
                self.assertEqual(fields(blocking), ["ai_policy"])
                self.assertIn("twice", blocking[0]["reason"])

    def test_a_case_variant_of_the_ai_policy_key_stops_on_ai_policy(self):
        for text in ("AI_POLICY: required\n", "Ai_Policy: required\n", '"AI_policy": required\n'):
            with self.subTest(text):
                blocking = cp.client_record({}, "o/r", self.origin_repo(text))[2]
                self.assertEqual(fields(blocking), ["ai_policy"])
                self.assertIn("not spelled ai_policy", blocking[0]["reason"])

    def test_yaml_spellings_of_the_ai_policy_key(self):
        for line in ("ai_policy : required", '"ai_policy": required', "'ai_policy': 'required'", "ai_policy: required # note"):
            with self.subTest(line):
                repo = self.origin_repo(f"{line}\n")
                self.assertEqual(cp.client_record({}, "o/r", repo)[3], "required")

    def test_a_nested_ai_policy_key_is_not_the_key(self):
        repo = self.origin_repo("rules:\n  ai_policy: required\n")
        self.assertEqual(cp.client_record({}, "o/r", repo), ("canon-first", None, [], None))

    def test_a_bad_mode_is_reported_before_ai_policy(self):
        blocking = cp.client_record({}, "o/r", self.origin_repo("mode: fast\nai_policy: nope\n"))[2]
        self.assertEqual(fields(blocking), ["mode"])

    def test_project_first_with_an_entry_uses_it(self):
        repo = self.origin_repo("# overlay\nmode: project-first\n")
        self.assertEqual(cp.client_record({"o/r": "/x.md"}, "o/r", repo), ("project-first", "/x.md", [], None))

    def test_bad_mode_stops_on_mode(self):
        repo = self.origin_repo("mode: fast\n")
        blocking = cp.client_record({}, "o/r", repo)[2]
        self.assertEqual(fields(blocking), ["mode"])
        self.assertTrue(blocking[0]["reason"].startswith("not an allowed value"))

    def test_file_without_a_mode_key_is_canon_first(self):
        repo = self.origin_repo("rules: []\n")
        self.assertEqual(cp.client_record({}, "o/r", repo), ("canon-first", None, [], None))

    def test_a_byte_order_mark_does_not_hide_the_mode(self):
        repo = self.origin_repo("\ufeffmode: project-first\n")
        self.assertEqual(cp.client_record({}, "o/r", repo)[0:2], ("project-first", None))

    def test_yaml_spellings_of_the_mode_key(self):
        for line in ("mode : project-first", '"mode": project-first', "'mode': project-first"):
            with self.subTest(line):
                repo = self.origin_repo(line + "\n")
                mode, rec, blocking, _ = cp.client_record({}, "o/r", repo)
                self.assertEqual((mode, rec, blocking), ("project-first", None, []))

    def test_a_nested_mode_key_is_not_the_mode(self):
        repo = self.origin_repo("rules:\n  mode: project-first\n")
        self.assertEqual(cp.client_record({}, "o/r", repo), ("canon-first", None, [], None))

    def test_a_kanon_file_the_reader_does_not_understand_stops_on_mode(self):
        for text in (
            "{mode: project-first}\n", "  mode: project-first\n", "  rules: []\n  mode: project-first\n",
            "? mode\n: project-first\n", "base: &b {mode: project-first}\n<<: *b\n", '"\\x6dode": project-first\n',
            "mode: project-first\n---\nmode: canon-first\n", "mode: project-first\n...\n", "- mode: project-first\n",
            "\tmode: project-first\n", "Mode: project-first\n", "mode: project-first\nMODE: canon-first\n",
            "%YAML 1.1\n---\nmode: project-first\n", "---\n---\nmode: project-first\n",
        ):
            with self.subTest(text):
                blocking = cp.client_record({}, "o/r", self.origin_repo(text))[2]
                self.assertEqual(fields(blocking), ["mode"])
                self.assertTrue(blocking[0]["reason"].startswith("unreadable"), blocking)

    def test_kanon_files_the_reader_accepts(self):
        overlay = "# overlay\nmode: project-first\nrules:\n  - id: x\n    severity: high\nsources:\n- CLAUDE.md\n"
        for text, expected in (
            ("mode: project-first\n", "project-first"),
            ("---\nmode: project-first\n", "project-first"),
            ("mode: project-first # note\n", "project-first"),
            ("rules:\n- a\nmode: project-first\n", "project-first"),
            (overlay, "project-first"),
            ("mode: project-first\r\nrules: []\r\n", "project-first"),
            ("x: a\u2028mode: project-first\n", "project-first"),
            ("description: \"project mode: strict\"\n", "canon-first"),
            ("x: |\n  mode: project-first\n", "canon-first"),
            ("rules:\n  mode: project-first\n", "canon-first"),
        ):
            with self.subTest(text):
                self.assertEqual(cp.client_record({}, "o/r", self.origin_repo(text))[0], expected)

    def test_an_empty_mode_stops_on_mode(self):
        for text in ("mode:\n", 'mode: ""\n', "mode: # nothing\n"):
            with self.subTest(text):
                blocking = cp.client_record({}, "o/r", self.origin_repo(text))[2]
                self.assertEqual(blocking, [{"field": "mode", "reason": "empty"}])
        blocking = cp.client_record({}, "o/r", self.origin_repo("mode: &a project-first\n"))[2]
        self.assertTrue(blocking[0]["reason"].startswith("not an allowed value"))

    def test_a_tag_named_origin_main_does_not_shadow_the_remote_ref(self):
        repo = self.origin_repo()
        git(repo, "tag", "origin/main")
        put(repo, ".ai/kanon.yml", "mode: project-first\nai_policy: required\n")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "overlay")
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
        mode, rec, blocking, _ = cp.client_record({}, "o/r", repo)
        self.assertEqual((mode, rec), ("project-first", None))
        self.assertEqual(fields(blocking), ["record"])

    def test_a_worktree_without_the_file_still_reads_origin_main(self):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        put(repo, "README.md", "hello\n")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "before")
        git(repo, "branch", "run")
        put(repo, ".ai/kanon.yml", "mode: project-first\n")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "overlay")
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
        worktree = os.path.join(self.tmp(), "run")
        git(repo, "worktree", "add", "-q", worktree, "run")
        self.assertFalse(os.path.exists(os.path.join(worktree, ".ai")))
        self.assertEqual(cp.client_record({}, "o/r", worktree)[0:2], ("project-first", None))
        put(repo, ".ai/kanon.yml", "mode: canon-first\n")
        self.assertEqual(cp.client_record({}, "o/r", repo)[0], "project-first")

    def test_a_folder_that_is_not_a_repo_stops_on_mode(self):
        blocking = cp.client_record({}, "o/r", self.tmp())[2]
        self.assertEqual(fields(blocking), ["mode"])
        self.assertTrue(blocking[0]["reason"].startswith("unreadable"))

    def test_a_subfolder_of_a_project_first_repo_stops_on_mode(self):
        repo = self.origin_repo("mode: project-first\n")
        sub = os.path.join(repo, "app")
        os.makedirs(sub)
        blocking = cp.client_record({}, "o/r", sub)[2]
        self.assertEqual(fields(blocking), ["mode"])
        self.assertIn("top level", blocking[0]["reason"])

    def test_a_plain_folder_inside_another_repo_stops_on_mode(self):
        repo = self.origin_repo()
        plain = os.path.join(repo, "plain")
        os.makedirs(plain)
        blocking = cp.client_record({}, "o/r", plain)[2]
        self.assertEqual(fields(blocking), ["mode"])
        self.assertIn("top level", blocking[0]["reason"])

    def test_the_kanon_file_is_looked_up_from_the_tree_root_not_the_folder(self):
        repo = self.origin_repo("mode: project-first\n")
        sub = os.path.join(repo, "app")
        os.makedirs(sub)
        self.assertEqual(cp.kanon_yml_at(sub), "mode: project-first\n")

    def test_a_repo_given_through_a_symlink_is_still_the_top_level(self):
        repo = self.origin_repo("mode: project-first\nai_policy: required\n")
        link = os.path.join(self.tmp(), "link")
        os.symlink(repo, link)
        mode, rec, blocking, _ = cp.client_record({}, "o/r", link)
        self.assertEqual((mode, rec, fields(blocking)), ("project-first", None, ["record"]))

    def test_a_second_mode_line_stops_on_mode(self):
        for text in ("mode: canon-first\nmode: project-first\n", "mode: project-first\nmode: project-first\n"):
            with self.subTest(text):
                repo = self.origin_repo(text)
                blocking = cp.client_record({}, "o/r", repo)[2]
                self.assertEqual(fields(blocking), ["mode"])
                self.assertIn("twice", blocking[0]["reason"])

    def test_a_symlinked_kanon_file_stops_on_mode(self):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        put(repo, "README.md", "mode: canon-first\n")
        os.makedirs(os.path.join(repo, ".ai"))
        os.symlink(os.path.join("..", "README.md"), os.path.join(repo, ".ai", "kanon.yml"))
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "init")
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
        blocking = cp.client_record({}, "o/r", repo)[2]
        self.assertEqual(fields(blocking), ["mode"])
        self.assertIn("symlink", blocking[0]["reason"])

    def test_a_symlinked_ai_folder_stops_on_mode(self):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        put(repo, "elsewhere/kanon.yml", "mode: project-first\n")
        os.symlink("elsewhere", os.path.join(repo, ".ai"))
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "init")
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
        blocking = cp.client_record({}, "o/r", repo)[2]
        self.assertEqual(fields(blocking), ["mode"])
        self.assertIn("symlink", blocking[0]["reason"])

    def test_a_symlink_inside_the_ai_folder_is_not_the_kanon_file(self):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        put(repo, "README.md", "hello\n")
        put(repo, ".ai/kanon.yml", "mode: canon-first\n")
        put(repo, ".ai/notes.md", "notes\n")
        os.symlink(os.path.join("..", "README.md"), os.path.join(repo, ".ai", "AGENTS.md"))
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "init")
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
        self.assertEqual(cp.client_record({}, "o/r", repo), ("canon-first", None, [], None))

    def test_replace_refs_do_not_swap_the_commit_that_is_read(self):
        repo = self.origin_repo("mode: project-first\n")
        real = git(repo, "rev-parse", "HEAD")
        git(repo, "rm", "-q", ".ai/kanon.yml")
        git(repo, "commit", "-q", "-m", "without the file")
        git(repo, "replace", real, git(repo, "rev-parse", "HEAD"))
        self.assertEqual(cp.client_record({}, "o/r", repo)[0], "project-first")

    def test_git_environment_variables_do_not_redirect_the_lookup(self):
        a = self.origin_repo("mode: project-first\nai_policy: required\n")
        b = self.origin_repo()
        old = os.environ.get("GIT_DIR")
        os.environ["GIT_DIR"] = os.path.join(b, ".git")

        def restore():
            if old is None:
                os.environ.pop("GIT_DIR", None)
            else:
                os.environ["GIT_DIR"] = old

        self.addCleanup(restore)
        mode, rec, blocking, _ = cp.client_record({}, "o/r", a)
        self.assertEqual((mode, rec, fields(blocking)), ("project-first", None, ["record"]))

    def test_case_variants_and_odd_entries_around_the_kanon_file_stop_on_mode(self):
        good = "mode: canon-first\n"
        cases = {
            "root .AI": ([("040000", ".AI", [("100644", "kanon.yml", good)])], "case variant"),
            "root .Ai next to .ai": (
                [("040000", ".ai", []), ("040000", ".Ai", [("100644", "kanon.yml", good)])], "case variant"),
            "Kanon.yml": ([("040000", ".ai", [("100644", "Kanon.yml", good)])], "case variant"),
            "kanon.yaml": ([("040000", ".ai", [("100644", "kanon.yaml", good)])], "case variant"),
            "kanon.yml and KANON.YML": (
                [("040000", ".ai", [("100644", "kanon.yml", good), ("100644", "KANON.YML", good)])], "case variant"),
            ".ai gitlink": ([("160000", ".ai", None)], ".ai is not a folder"),
            ".ai file": ([("100644", ".ai", good)], ".ai is not a folder"),
            "kanon.yml gitlink": ([("040000", ".ai", [("160000", "kanon.yml", None)])], "not a regular file"),
            "kanon.yml folder": (
                [("040000", ".ai", [("040000", "kanon.yml", [("100644", "x", good)])])], "not a regular file"),
        }
        for label, (entries, expected) in cases.items():
            with self.subTest(label):
                blocking = cp.client_record({}, "o/r", self.plumbing_repo(entries))[2]
                self.assertEqual(fields(blocking), ["mode"])
                self.assertIn(expected, blocking[0]["reason"])

    def test_an_executable_kanon_file_and_unrelated_entries_are_fine(self):
        repo = self.plumbing_repo([
            ("040000", ".ai", [("100755", "kanon.yml", "mode: project-first\n"), ("100644", "notes.md", "x")]),
            ("100644", "README.md", "hello\n"),
        ])
        self.assertEqual(cp.client_record({}, "o/r", repo)[0:2], ("project-first", None))

    def test_a_repo_without_origin_main_stops_on_mode(self):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        self.assertEqual(fields(cp.client_record({}, "o/r", repo)[2]), ["mode"])


class Scan(TempDirs):
    def repo_with_policy_files(self):
        repo = self.tmp()
        put(repo, "README.md", "Intro.\nWe use AI tools here.\n")
        put(repo, ".aiignore", "# secrets\nsecrets/\n\n*.env\n")
        put(repo, "docs/CONTRIBUTING.md", "Do not paste code into ChatGPT.\n")
        put(repo, "docs/README.md", "AI in docs readme\n")
        put(repo, "app/Secret.php", "<?php // AI\n")
        put(repo, "composer.json", '{"description": "AI"}\n')
        return repo

    def test_scan_opens_only_the_policy_files(self):
        repo = self.repo_with_policy_files()
        with opened_files() as paths:
            cp.scan(repo)
        self.assertEqual(under(paths, repo), [".aiignore", "README.md", os.path.join("docs", "CONTRIBUTING.md")])

    def test_scan_warnings(self):
        repo = self.repo_with_policy_files()
        warnings = cp.scan(repo)
        self.assertIn({"file": ".aiignore", "signal": "ignore-file", "patterns": ["secrets/", "*.env"]}, warnings)
        self.assertIn({"file": "README.md", "line": 2, "signal": "ai-clause", "text": "We use AI tools here."}, warnings)
        self.assertIn(
            {
                "file": os.path.join("docs", "CONTRIBUTING.md"),
                "line": 1,
                "signal": "ai-clause",
                "text": "Do not paste code into ChatGPT.",
            },
            warnings,
        )
        self.assertEqual(len(warnings), 3)

    def test_scan_reads_every_listed_form_and_nothing_else(self):
        repo = self.tmp()
        put(repo, ".cursorignore", "build/\n")
        put(repo, "CONTRIBUTING", "Copilot is fine.\n")
        put(repo, "README.txt", "Intro.\n")
        put(repo, ".github/CONTRIBUTING.md", "LLMs are welcome.\n")
        put(repo, "docs/contributing.rst", "Intro.\n")
        for outside in ("src/README.md", ".github/workflows/CONTRIBUTING.md", "docs/guide/CONTRIBUTING.md", "NOTES.md"):
            put(repo, outside, "AI\n")
        with opened_files() as paths:
            warnings = cp.scan(repo)
        listed = [
            ".cursorignore",
            "CONTRIBUTING",
            os.path.join(".github", "CONTRIBUTING.md"),
            "README.txt",
            os.path.join("docs", "contributing.rst"),
        ]
        self.assertEqual(under(paths, repo), sorted(listed))
        self.assertEqual(
            sorted((w["file"], w["signal"]) for w in warnings),
            sorted([
                (".cursorignore", "ignore-file"),
                ("CONTRIBUTING", "ai-clause"),
                (os.path.join(".github", "CONTRIBUTING.md"), "ai-clause"),
            ]),
        )

    def test_a_dotted_abbreviation_is_an_ai_clause(self):
        repo = self.tmp()
        put(repo, "README.md", "Use of A.I. tools is banned.\n")
        self.assertEqual(
            cp.scan(repo),
            [{"file": "README.md", "line": 1, "signal": "ai-clause", "text": "Use of A.I. tools is banned."}],
        )

    def test_ai_clause_matches_the_names_and_not_the_common_words(self):
        for text, hit in (
            ("Move the cursor to the end.", False), ("DB cursor pagination", False), ("Cursor is our editor.", True),
            ("Claude Monet painting", True), ("Ask Claude.", True), ("See example.ai", False),
            ("ai tools are banned", True), ("generative grammar", False), ("Generative AI is banned.", True), ("generative ai is banned.", True),
            ("We use Copilot.", True), ("copilot program", False), ("LLM", True), ("llms are banned", True), ("GPT-4", True),
            ("Do not use AI tools.", True), ("No A.I. please", True), ("Artificial Intelligence", True),
            ("Large Language Models", True), ("MAIN", False), ("AIM", False),
        ):
            with self.subTest(text):
                self.assertEqual(bool(cp.AI_CLAUSE.search(text)), hit)

    def test_the_git_scan_reads_origin_main_and_opens_nothing_in_the_worktree(self):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        put(repo, "src/app.txt", "x\n")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "before")
        git(repo, "branch", "run")
        put(repo, "README.md", "Intro.\nWe use AI tools here.\n")
        put(repo, "docs/CONTRIBUTING.md", "Do not paste code into ChatGPT.\n")
        put(repo, ".aiignore", "# secrets\nsecrets/\n")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "policy")
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
        worktree = os.path.join(self.tmp(), "run")
        git(repo, "worktree", "add", "-q", worktree, "run")
        put(worktree, "README.md", "A clean readme.\n")
        self.assertEqual(cp.scan(worktree), [])
        scan_git = getattr(cp, "scan_git", None)
        self.assertIsNotNone(scan_git, "check-policy.py has no scan_git")
        with opened_files() as paths:
            warnings = scan_git(worktree)
        self.assertEqual(under(paths, worktree), [])
        self.assertEqual(
            sorted((w["file"], w["signal"]) for w in warnings),
            sorted([
                (".aiignore", "ignore-file"),
                ("README.md", "ai-clause"),
                (os.path.join("docs", "CONTRIBUTING.md"), "ai-clause"),
            ]),
        )
        self.assertIn({"file": "README.md", "line": 2, "signal": "ai-clause", "text": "We use AI tools here."}, warnings)

    def test_the_git_scan_matches_names_without_regard_to_case(self):
        repo = self.plumbing_repo([
            ("100644", ".AIIgnore", "secrets/\n"),
            ("100644", ".cursorignore", "a/\n"),
            ("100644", ".CursorIgnore", "b/\n"),
            ("040000", "Docs", [("100644", "CONTRIBUTING.md", "Copilot\n")]),
            ("040000", "docs", [("100644", "Contributing.md", "Cursor is banned\n")]),
            ("040000", ".GitHub", [("100644", "contributing", "No AI\n")]),
        ])
        scan_git = getattr(cp, "scan_git", None)
        self.assertIsNotNone(scan_git, "check-policy.py has no scan_git")
        self.assertEqual(
            sorted((w["file"], w["signal"]) for w in scan_git(repo)),
            sorted([
                (".AIIgnore", "ignore-file"), (".cursorignore", "ignore-file"), (".CursorIgnore", "ignore-file"),
                (os.path.join("Docs", "CONTRIBUTING.md"), "ai-clause"),
                (os.path.join("docs", "Contributing.md"), "ai-clause"),
                (os.path.join(".GitHub", "contributing"), "ai-clause"),
            ]),
        )

    def test_the_git_scan_classifies_entries_by_mode(self):
        repo = self.plumbing_repo([
            ("120000", "README.md", "app/x.php"),
            ("040000", "CONTRIBUTING", [("100644", "inner", "AI")]),
            ("160000", ".aiignore", None),
            ("100755", ".cursorignore", "build/\n"),
            ("040000", "docs", [("100644", "CONTRIBUTING.md", "Copilot\n"), ("040000", "README.md", [])]),
            ("120000", ".github", "app"),
            ("100644", "NOTES.md", "AI\n"),
            ("040000", "src", [("100644", "README.md", "AI\n")]),
        ])
        scan_git = getattr(cp, "scan_git", None)
        self.assertIsNotNone(scan_git, "check-policy.py has no scan_git")
        self.assertEqual(
            sorted((w["file"], w["signal"]) for w in scan_git(repo)),
            sorted([
                ("README.md", "symlink"), ("CONTRIBUTING", "unreadable"), (".aiignore", "unreadable"),
                (".cursorignore", "ignore-file"), (".github", "symlink"),
                (os.path.join("docs", "CONTRIBUTING.md"), "ai-clause"),
            ]),
        )

    def test_the_git_scan_decodes_with_replacement_and_reports_a_missing_ref(self):
        repo = self.plumbing_repo([("100644", "README.md", "caf\xe9 uses AI\n")])
        scan_git = getattr(cp, "scan_git", None)
        self.assertIsNotNone(scan_git, "check-policy.py has no scan_git")
        self.assertEqual([w["signal"] for w in scan_git(repo)], ["ai-clause"])
        self.assertEqual(scan_git(repo, "refs/remotes/origin/gone"), [{"file": ".", "signal": "unreadable"}])

    def test_a_policy_name_that_is_not_a_regular_file_is_unreadable(self):
        repo = self.tmp()
        put(repo, "README/inner.md", "AI\n")
        os.mkdir(os.path.join(repo, ".aiignore"))
        with opened_files() as paths:
            warnings = cp.scan(repo)
        self.assertEqual(
            sorted((w["file"], w["signal"]) for w in warnings),
            [(".aiignore", "unreadable"), ("README", "unreadable")],
        )
        self.assertEqual(under(paths, repo), [])

    @unittest.skipIf(os.geteuid() == 0, "root ignores file modes")
    def test_a_file_or_folder_that_cannot_be_read_is_unreadable(self):
        repo = self.tmp()
        put(repo, "README.md", "AI\n")
        put(repo, "docs/CONTRIBUTING.md", "AI\n")
        for rel in ("README.md", "docs"):
            os.chmod(os.path.join(repo, rel), 0)
            self.addCleanup(os.chmod, os.path.join(repo, rel), 0o755)
        self.assertEqual(
            sorted((w["file"], w["signal"]) for w in cp.scan(repo)),
            [("README.md", "unreadable"), ("docs", "unreadable")],
        )

    def test_a_symlinked_policy_file_is_not_opened(self):
        repo = self.tmp()
        put(repo, "app/x.php", "<?php // AI\n")
        os.symlink(os.path.join("app", "x.php"), os.path.join(repo, "README.md"))
        with opened_files() as paths:
            warnings = cp.scan(repo)
        self.assertEqual(warnings, [{"file": "README.md", "signal": "symlink"}])
        self.assertEqual(under(paths, repo), [])

    def test_a_symlinked_docs_folder_is_not_listed(self):
        repo = self.tmp()
        put(repo, "app/CONTRIBUTING.md", "AI\n")
        os.symlink("app", os.path.join(repo, "docs"))
        self.assertEqual(cp.scan(repo), [{"file": "docs", "signal": "symlink"}])

    def test_no_scan_on_a_stop(self):
        repo = self.repo_with_policy_files()
        out = io.StringIO()
        argv = ["--record", os.path.join(RECORDS, "forbidding.md"), "--repo", repo, "--model", "claude-opus-5-5"]
        with opened_files() as paths, contextlib.redirect_stdout(out):
            code = cp.main(argv)
        result = json.loads(out.getvalue())
        self.assertEqual(code, 1)
        self.assertEqual(result["warnings"], [])
        self.assertEqual(under(paths, repo), [])


class Cli(TempDirs):
    def run_cli(self, *args, env=None):
        env = {**GIT_ENV, **(env or {})}
        proc = subprocess.run([sys.executable, SCRIPT, *args], capture_output=True, text=True, env=env)
        try:
            out = json.loads(proc.stdout)
        except ValueError:
            out = None
        return proc.returncode, out, proc.stderr

    def test_exit_codes(self):
        repo = self.origin_repo()
        put(repo, "README.md", "Uses AI.\n")
        common = ["--repo", repo, "--model", "claude-opus-5-5"]
        allowing = os.path.join(RECORDS, "allowing.md")
        registry_dir = self.tmp()
        registry = os.path.join(registry_dir, "ai-policy.json")

        with self.subTest("allowing record continues"):
            code, out, _ = self.run_cli("--record", allowing, *common)
            self.assertEqual((code, out["result"]), (0, "continue"))
            self.assertEqual(out["blocking"], [])
            self.assertEqual(out["warnings"][0]["signal"], "ai-clause")

        with self.subTest("forbidding record stops"):
            code, out, _ = self.run_cli("--record", os.path.join(RECORDS, "forbidding.md"), *common)
            self.assertEqual((code, out["result"]), (1, "stop"))
            self.assertEqual(fields(out["blocking"]), ["ai_allowed", "code_leaves_machine"])

        with self.subTest("factory-run step stops on commit_ai_files"):
            code, out, _ = self.run_cli("--record", allowing, "--step", "factory-run", *common)
            self.assertEqual((code, out["result"]), (1, "stop"))
            self.assertEqual(fields(out["blocking"]), ["commit_ai_files"])

        with self.subTest("empty registry is not a client"):
            put(registry_dir, "ai-policy.json", "{}")
            code, out, _ = self.run_cli("--registry", registry, "--repo-name", "o/r", *common)
            self.assertEqual((code, out["result"], out["mode"]), (0, "not-client", "canon-first"))
            self.assertEqual(out["warnings"], [])

        with self.subTest("registry entry runs the record"):
            put(registry_dir, "ai-policy.json", json.dumps({"o/r": allowing}))
            code, out, _ = self.run_cli("--registry", registry, "--repo-name", "o/r", "--step", "factory-run", *common)
            self.assertEqual((code, out["result"]), (1, "stop"))
            self.assertEqual(fields(out["blocking"]), ["commit_ai_files"])

        with self.subTest("a folder that is not a repo stops on mode"):
            code, out, _ = self.run_cli(
                "--registry", registry, "--repo-name", "o/r", "--repo", self.tmp(), "--model", "m"
            )
            self.assertEqual((code, out["result"], fields(out["blocking"])), (1, "stop", ["mode"]))

    def test_a_kanon_yml_that_is_not_utf8_stops_on_mode(self):
        repo = self.origin_repo(b"mode: \xff\xfe\n")
        registry_dir = self.tmp()
        put(registry_dir, "ai-policy.json", "{}")
        code, out, _ = self.run_cli(
            "--registry", os.path.join(registry_dir, "ai-policy.json"), "--repo-name", "o/r",
            "--repo", repo, "--model", "m",
        )
        self.assertEqual((code, fields(out["blocking"])), (1, ["mode"]))
        self.assertTrue(out["blocking"][0]["reason"].startswith("unreadable"))

    def registry_stop(self, registry):
        code, out, _ = self.run_cli(
            "--registry", registry, "--repo-name", "o/r", "--repo", self.origin_repo(), "--model", "m"
        )
        self.assertEqual((code, out["result"], fields(out["blocking"])), (1, "stop", ["record"]))
        self.assertTrue(out["blocking"][0]["reason"].startswith("unreadable registry"))

    def test_a_dangling_symlink_registry_stops_on_record(self):
        registry = os.path.join(self.tmp(), "ai-policy.json")
        os.symlink(os.path.join(self.tmp(), "nowhere.json"), registry)
        self.registry_stop(registry)

    @unittest.skipIf(os.geteuid() == 0, "root ignores file modes")
    def test_a_registry_in_a_folder_that_cannot_be_entered_stops_on_record(self):
        folder = self.tmp()
        put(folder, "ai-policy.json", "{}")
        os.chmod(folder, 0)
        self.addCleanup(os.chmod, folder, 0o755)
        self.registry_stop(os.path.join(folder, "ai-policy.json"))

    def test_a_registry_with_a_key_given_twice_stops_on_record(self):
        directory = self.tmp()
        put(directory, "ai-policy.json", '{"o/r": "/forbid.md", "o/r": "/allow.md"}')
        self.registry_stop(os.path.join(directory, "ai-policy.json"))

    def test_a_registry_that_is_a_folder_stops_on_record(self):
        self.registry_stop(self.tmp())

    def test_a_registry_under_a_dangling_symlinked_folder_stops_on_record(self):
        base = self.tmp()
        link = os.path.join(base, "link")
        os.symlink(os.path.join(base, "nowhere"), link)
        self.registry_stop(os.path.join(link, "ai-policy.json"))
        self.registry_stop(os.path.join(link, "deeper", "ai-policy.json"))

    def test_a_registry_under_a_missing_folder_is_still_an_empty_one(self):
        code, out, _ = self.run_cli(
            "--registry", os.path.join(self.tmp(), "missing", "ai-policy.json"), "--repo-name", "o/r",
            "--repo", self.origin_repo(), "--model", "m",
        )
        self.assertEqual((code, out["result"]), (0, "not-client"))

    def test_the_registry_form_scans_origin_main_not_the_worktree(self):
        repo = self.origin_repo()
        put(repo, "README.md", "We use AI tools here.\n")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "readme")
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
        put(repo, "README.md", "Clean on disk.\n")
        registry_dir = self.tmp()
        put(registry_dir, "ai-policy.json", json.dumps({"o/r": os.path.join(RECORDS, "allowing.md")}))
        common = ["--registry", os.path.join(registry_dir, "ai-policy.json"), "--repo-name", "o/r", "--repo", repo]
        code, out, _ = self.run_cli(*common, "--model", "claude-opus-5-5")
        self.assertEqual((code, out["result"]), (0, "continue"))
        self.assertEqual([(w["file"], w["signal"]) for w in out["warnings"]], [("README.md", "ai-clause")])

    def test_an_absent_registry_is_an_empty_one(self):
        code, out, _ = self.run_cli(
            "--registry", os.path.join(self.tmp(), "gone.json"), "--repo-name", "o/r",
            "--repo", self.origin_repo(), "--model", "m",
        )
        self.assertEqual((code, out["result"]), (0, "not-client"))

    def test_tilde_paths_expand_to_the_home_folder(self):
        home = self.tmp()
        shutil.copy(os.path.join(RECORDS, "allowing.md"), os.path.join(home, "record.md"))
        put(home, "ai-policy.json", json.dumps({"o/r": "~/record.md"}))
        common = ["--repo", self.origin_repo(), "--model", "claude-opus-5-5"]
        for args in (("--record", "~/record.md"), ("--registry", "~/ai-policy.json", "--repo-name", "o/r")):
            with self.subTest(args[0]):
                code, out, _ = self.run_cli(*args, *common, env={"HOME": home})
                self.assertEqual((code, out["result"], out["blocking"]), (0, "continue", []))

    def test_usage_errors_exit_2(self):
        common = ["--repo", self.tmp(), "--model", "m"]
        record_path = os.path.join(RECORDS, "allowing.md")
        self.assertEqual(self.run_cli("--record", record_path, "--registry", "r.json", "--repo-name", "o/r", *common)[0], 2)
        self.assertEqual(self.run_cli(*common)[0], 2)
        self.assertEqual(self.run_cli("--registry", "r.json", *common)[0], 2)

    def test_a_repo_name_that_is_not_owner_slash_name_exits_2(self):
        registry = os.path.join(self.tmp(), "ai-policy.json")
        put(os.path.dirname(registry), "ai-policy.json", "{}")
        for name in (
            "o", "o/r/x", "o/r.git", "/r", "o/", "o/r ", "o/r\n", "o/r?", "o\\r", "o/\u00e9",
            "../x", "o/..", "./x", "o/.", "..", ".",
        ):
            with self.subTest(name):
                code, _, _ = self.run_cli(
                    "--registry", registry, "--repo-name", name, "--repo", self.origin_repo(), "--model", "m"
                )
                self.assertEqual(code, 2)
        code, out, _ = self.run_cli(
            "--registry", registry, "--repo-name", "My-Org/my_repo.v2", "--repo", self.origin_repo(), "--model", "m"
        )
        self.assertEqual((code, out["result"]), (0, "not-client"))

    def test_a_registry_key_that_is_not_owner_slash_name_stops_on_record(self):
        for key in ("o", "o/r.git", "o/r/x", "o/r ", "*/r", "\u00e9/r", "../x", "o/..", "./x", "o/."):
            with self.subTest(key):
                registry = {key: "/x.md", "o/r": "/y.md"}
                blocking = cp.client_record(registry, "o/r", self.origin_repo())[2]
                self.assertEqual(blocking, [{"field": "record", "reason": f"registry key is not owner/name: {key}"}])

    def test_a_repo_that_is_not_a_directory_exits_2(self):
        record_path = os.path.join(RECORDS, "allowing.md")
        for repo in (os.path.join(self.tmp(), "missing"), record_path):
            with self.subTest(repo):
                self.assertEqual(self.run_cli("--record", record_path, "--repo", repo, "--model", "m")[0], 2)

    def test_unreadable_registry_stops_on_record(self):
        directory = self.tmp()
        put(directory, "ai-policy.json", "[1]")
        code, out, _ = self.run_cli(
            "--registry", os.path.join(directory, "ai-policy.json"), "--repo-name", "o/r",
            "--repo", self.origin_repo(), "--model", "m",
        )
        self.assertEqual((code, fields(out["blocking"])), (1, ["record"]))
        self.assertIn("mode", out)
        self.assertIsNone(out["mode"])
        self.assertIsNone(out["ai_policy"])

    def test_the_registry_form_reports_mode_and_ai_policy(self):
        directory = self.tmp()
        put(directory, "ai-policy.json", "{}")
        registry = os.path.join(directory, "ai-policy.json")
        for text, expected in (
            ("mode: project-first\n", (0, "not-client", "project-first", None, [])),
            ("mode: project-first\nai_policy: required\n", (1, "stop", "project-first", "required", ["record"])),
        ):
            with self.subTest(text):
                code, out, _ = self.run_cli(
                    "--registry", registry, "--repo-name", "o/r", "--repo", self.origin_repo(text), "--model", "m")
                self.assertEqual(
                    (code, out["result"], out["mode"], out["ai_policy"], fields(out["blocking"])), expected)


if __name__ == "__main__":
    unittest.main()
