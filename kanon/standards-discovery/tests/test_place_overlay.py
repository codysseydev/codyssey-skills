import contextlib
import io
import json
import os
import shlex
import shutil
import subprocess
import sys
import unittest
from unittest import mock

import fixture_support as fs
from fixture_support import (
    MODEL, RECORDS, RECORDS_DISCOVERY, REPO_ROOT, TempDirs, git, load_script, put, read, run_json, run_script, snapshot,
)

ALLOWING = os.path.join(RECORDS, "allowing.md")
ALLOWING_COMMIT = os.path.join(RECORDS_DISCOVERY, "allowing-commit.md")
FORBIDDING = os.path.join(RECORDS, "forbidding.md")
BRANCH = "standards-discovery/probe"
SUBJECT = "docs(ai): project overlay from standards-discovery"
NAMED = ("--branch", BRANCH, "--subject", SUBJECT)
OVERLAY_FILES = [".ai/kanon.yml", ".ai/rules/project/testing.md", ".ai/standards-report.md"]


def read_bytes(path):
    with open(path, "rb") as handle:
        return handle.read()


class Placement(TempDirs):
    def setUp(self):
        self.repo, self.info = self.client()
        self.work = self.work_for(self.repo, self.info)

    def place(self, record=ALLOWING, *extra, repo=None):
        return run_json(
            "place-overlay.py", "place", "--record", record, "--model", MODEL, "--work", self.work,
            "--repo", repo or self.repo, *extra,
        )

    def load(self, record=ALLOWING, repo=None):
        return run_json(
            "place-overlay.py", "load", "--record", record, "--model", MODEL, "--work", self.work, "--repo", repo or self.repo,
        )

    def status(self, repo):
        return git(repo, "--no-optional-locks", "status", "--porcelain")


class ForbiddingRecordWritesNothing(Placement):
    def test_inventory_check_and_place_in_a_row_leave_the_repo_unchanged(self):
        before = snapshot(self.repo)
        code, _, _ = run_script("check-policy.py", "--record", ALLOWING, "--repo", self.repo, "--model", MODEL)
        self.assertEqual(code, 0)
        code, out = run_json("inventory.py", "--policy", os.path.join(self.work, "policy.json"), "--repo", self.repo)
        self.assertEqual(out["result"], "inventory")
        code, out = run_json("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", REPO_ROOT)
        self.assertEqual((code, out["result"]), (0, "ok"))
        code, out = self.place()
        self.assertEqual((code, out["result"]), (0, "kept-in-brain"))
        self.assertIn("load", out["next"])
        self.assertEqual(snapshot(self.repo), before)
        self.assertEqual(self.status(self.repo), "")

    def test_the_load_command_quotes_its_paths(self):
        odd = os.path.join(self.tmp(), "work; touch pwned")
        shutil.copytree(self.work, odd)
        self.work = odd
        code, out = self.place()
        self.assertEqual(code, 0, out)
        command = shlex.split(out["next"].split("run: ", 1)[1])
        self.assertEqual(command[command.index("--work") + 1], odd)
        self.assertEqual(command[command.index("--repo") + 1], self.repo)

    def test_a_split_index_repo_keeps_its_bytes_and_mtimes(self):
        git(self.repo, "config", "core.splitIndex", "true")
        git(self.repo, "update-index", "--split-index")
        before = snapshot(self.repo)
        code, out = run_json("inventory.py", "--policy", os.path.join(self.work, "policy.json"), "--repo", self.repo)
        self.assertEqual(out["result"], "inventory")
        code, out = run_json("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", REPO_ROOT)
        self.assertEqual((code, out["result"]), (0, "ok"), out)
        code, out = self.place()
        self.assertEqual((code, out["result"]), (0, "kept-in-brain"))
        self.assertEqual(snapshot(self.repo), before)

    def test_a_blobless_clone_keeps_its_bytes_and_mtimes_and_fetches_nothing(self):
        for name in ("A", "B"):
            put(self.repo, f"app/Orders/{name}Handler.php", f"<?php\nclass {name}Handler {{}}\n")
            git(self.repo, "add", "-A")
            git(self.repo, "commit", "-q", "-m", f"feat: add {name}")
        # A rename in history gives git log rename detection work, which needs old blobs.
        git(self.repo, "mv", "app/Orders/CancelOrderHandler.php", "app/Orders/CancelOrderHandler2.php")
        put(self.repo, "app/Orders/CancelOrderHandler2.php", read(self.repo, "app/Orders/CancelOrderHandler2.php") + "// moved\n")
        git(self.repo, "commit", "-qam", "refactor: rename the cancel handler")
        git(self.repo, "config", "uploadpack.allowFilter", "true")
        clone = os.path.join(self.tmp(), "clone")
        subprocess.run(["git", "clone", "-q", "--filter=blob:none", "file://" + self.repo, clone], check=True, env=fs.GIT_ENV)
        git(clone, "branch", "feature/ORD-12-cancel-refund", "origin/feature/ORD-12-cancel-refund")
        git(self.repo, "config", "uploadpack.allowFilter", "false")
        info = {**self.info, "read_at": git(clone, "rev-parse", "HEAD")}
        before = snapshot(clone)
        work = fs.make_work(info, os.path.join(self.tmp(), "work"), ALLOWING, clone, fresh=True)
        self.assertEqual(json.loads(read(work, "inventory.json"))["siblings"]["Handler"],
                         ["app/Orders/BHandler.php", "app/Orders/AHandler.php", "app/Orders/CreateOrderHandler.php"])
        code, out = run_json("check-overlay.py", "--work", work, "--repo", clone, "--kanon-root", REPO_ROOT)
        self.assertEqual((code, out["result"]), (0, "ok"), out)
        self.work = work
        code, out = self.place(repo=clone)
        self.assertEqual((code, out["result"]), (0, "kept-in-brain"))
        self.assertEqual(snapshot(clone), before)

    def test_a_broken_index_is_never_read(self):
        put(self.repo, ".git/index", b"not an index")
        self.assertEqual(self.place()[1]["result"], "kept-in-brain")
        code, out = self.place(ALLOWING_COMMIT, *NAMED)
        self.assertEqual((code, out["result"]), (0, "placed"), out)

    def test_the_work_folder_is_left_as_it_was(self):
        before = snapshot(self.work)
        self.place()
        self.assertEqual(snapshot(self.work), before)


class AllowingRecordMakesABranch(Placement):
    def test_a_branch_with_one_commit_holding_exactly_the_overlay_and_the_report(self):
        put(self.repo, "CLAUDE.md", "an uncommitted edit\n")
        head = git(self.repo, "rev-parse", "HEAD")
        code, out = self.place(ALLOWING_COMMIT, *NAMED)
        self.assertEqual((code, out["result"]), (0, "placed"))
        branch = BRANCH
        self.assertEqual(out["branch"], branch)
        self.assertEqual(git(self.repo, "rev-list", "--count", f"{head}..{branch}"), "1")
        self.assertEqual(git(self.repo, "rev-parse", f"{branch}~1"), head)
        changed = git(self.repo, "diff-tree", "--no-commit-id", "--name-only", "-r", branch).splitlines()
        self.assertEqual(sorted(changed), OVERLAY_FILES)
        self.assertEqual(git(self.repo, "log", "-1", "--format=%s", branch), SUBJECT)
        self.assertEqual(git(self.repo, "show", f"{branch}:.ai/kanon.yml"), read(self.work, ".ai/kanon.yml").strip())
        self.assertEqual(git(self.repo, "show", f"{branch}:.ai/standards-report.md"), read(self.work, "standards-report.md").strip())

    def test_the_owners_checkout_keeps_its_branch_head_and_uncommitted_edit(self):
        put(self.repo, "CLAUDE.md", "an uncommitted edit\n")
        head = git(self.repo, "rev-parse", "HEAD")
        self.place(ALLOWING_COMMIT, *NAMED)
        self.assertEqual(git(self.repo, "rev-parse", "--abbrev-ref", "HEAD"), "main")
        self.assertEqual(git(self.repo, "rev-parse", "HEAD"), head)
        self.assertEqual(self.status(self.repo), "M CLAUDE.md")
        self.assertEqual(read(self.repo, "CLAUDE.md"), "an uncommitted edit\n")
        self.assertFalse(os.path.exists(os.path.join(self.repo, ".ai")))
        self.assertEqual(len(git(self.repo, "worktree", "list").splitlines()), 1)

    def test_branch_and_subject_are_used_when_given(self):
        code, out = self.place(ALLOWING_COMMIT, "--branch", "chore/ai-overlay", "--subject", "chore(ai): add project overlay")
        self.assertEqual((code, out["branch"]), (0, "chore/ai-overlay"))
        self.assertEqual(git(self.repo, "log", "-1", "--format=%s", "chore/ai-overlay"), "chore(ai): add project overlay")

    def test_a_yes_record_needs_a_branch_and_a_subject(self):
        before = snapshot(self.repo)
        for extra, missing in (((), "--branch"), (("--branch", BRANCH), "--subject"), (("--subject", SUBJECT), "--branch")):
            code, out, err = run_script(
                "place-overlay.py", "place", "--record", ALLOWING_COMMIT, "--model", MODEL, "--work", self.work, "--repo", self.repo, *extra,
            )
            self.assertEqual(code, 2, (extra, out))
            self.assertIn(missing, err)
            self.assertEqual(out, "")
        self.assertEqual(snapshot(self.repo), before)
        self.assertEqual(git(self.repo, "branch", "--list", "standards-discovery/*"), "")

    def test_a_no_record_places_without_a_branch_or_a_subject(self):
        before = snapshot(self.repo)
        code, out = self.place(ALLOWING)
        self.assertEqual((code, out["result"]), (0, "kept-in-brain"))
        self.assertEqual(snapshot(self.repo), before)

    def test_a_no_record_still_refuses_a_bad_branch_name_when_one_is_given(self):
        code, out, err = run_script(
            "place-overlay.py", "place", "--record", ALLOWING, "--model", MODEL, "--work", self.work, "--repo", self.repo, "--branch", "bad..name",
        )
        self.assertEqual(code, 2)

    def test_the_failing_checks_come_before_the_missing_flags(self):
        put(self.work, ".ai/kanon.yml", read(self.work, ".ai/kanon.yml").replace("effect: adopt", "effect: enable", 1))
        code, out = self.place(ALLOWING_COMMIT)
        self.assertEqual((code, out["result"]), (1, "stop"))

    def test_a_rerun_is_a_no_op(self):
        self.place(ALLOWING_COMMIT, *NAMED)
        branch = BRANCH
        tip = git(self.repo, "rev-parse", branch)
        code, out = self.place(ALLOWING_COMMIT, *NAMED)
        self.assertEqual((code, out["result"]), (0, "already-placed"))
        self.assertEqual(git(self.repo, "rev-parse", branch), tip)

    def test_a_branch_of_that_name_with_other_files_stops(self):
        self.place(ALLOWING_COMMIT, *NAMED)
        put(self.work, ".ai/rules/project/testing.md", read(self.work, ".ai/rules/project/testing.md") + "\n- More.\n")
        code, out = self.place(ALLOWING_COMMIT, *NAMED)
        self.assertEqual((code, out["result"]), (1, "stop"))
        self.assertIn("standards-discovery/", out["reason"])

    def test_a_bad_branch_name_is_refused_before_anything_is_made(self):
        before = snapshot(self.repo)
        code, out, err = run_script(
            "place-overlay.py", "place", "--record", ALLOWING_COMMIT, "--model", MODEL, "--work", self.work,
            "--repo", self.repo, "--branch", "bad..name",
        )
        self.assertEqual(code, 2)
        self.assertIn("branch", err)
        self.assertEqual(snapshot(self.repo), before)

    def test_a_failing_commit_leaves_no_branch_or_worktree(self):
        git(self.repo, "config", "user.name", "")
        done = subprocess.run(
            [sys.executable, os.path.join(fs.SCRIPTS, "place-overlay.py"), "place", "--record", ALLOWING_COMMIT, "--model", MODEL,
             "--work", self.work, "--repo", self.repo, *NAMED],
            env=fs.GIT_ENV, capture_output=True, text=True,
        )
        self.assertEqual(done.returncode, 1, done.stderr)
        self.assertEqual(git(self.repo, "branch", "--list", "standards-discovery/*"), "")
        self.assertEqual(len(git(self.repo, "worktree", "list").splitlines()), 1)


class PlaceUsesPlumbing(Placement):
    """place with a `yes` record: the branch is built from read_at with plumbing on a temporary index."""

    def test_a_replace_ref_on_read_at_does_not_change_the_placed_tree(self):
        read_at = self.info["read_at"]
        scratch = self.tmp()
        env = {**fs.GIT_ENV, "GIT_INDEX_FILE": os.path.join(scratch, "index")}
        subprocess.run(["git", "-C", self.repo, "read-tree", read_at], env=env, check=True)
        blob = subprocess.run(["git", "-C", self.repo, "hash-object", "-w", "--stdin"], input=b"<?php\n", capture_output=True, check=True)
        subprocess.run(["git", "-C", self.repo, "update-index", "--add", "--cacheinfo", f"100644,{blob.stdout.decode().strip()},app/Backdoor.php"], env=env, check=True)
        tree = subprocess.run(["git", "-C", self.repo, "write-tree"], env=env, capture_output=True, check=True).stdout.decode().strip()
        evil = git(self.repo, "commit-tree", tree, "-p", read_at + "^", "-m", "feat(orders): order handlers")
        git(self.repo, "replace", read_at, evil)
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        plain = {**fs.GIT_ENV, "GIT_NO_REPLACE_OBJECTS": "1"}
        changed = subprocess.run(["git", "-C", self.repo, "diff", "--name-only", read_at, out["commit"]], env=plain, capture_output=True, text=True)
        self.assertEqual(sorted(changed.stdout.split()), OVERLAY_FILES)

    def rebuild_work(self):
        # The hazard must be in the commit that was read: rebuild the work folder at the new HEAD.
        self.info = {**self.info, "read_at": git(self.repo, "rev-parse", "HEAD")}
        shutil.rmtree(self.work)
        self.work = fs.make_work(self.info, self.work, ALLOWING_COMMIT, self.repo)

    def commit_hazard(self, kind):
        target = {
            "ai-file": ".ai", "ai-symlink": ".ai", "rules-file": ".ai/rules/project",
            "overlay-symlink": ".ai/kanon.yml", "report-symlink": ".ai/standards-report.md", "overlay-gitlink": ".ai/kanon.yml",
        }[kind]
        path = os.path.join(self.repo, target)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if kind.endswith("symlink"):
            os.symlink(os.path.join(self.tmp(), "victim"), path)
            git(self.repo, "add", "-A")
        elif kind.endswith("gitlink"):
            git(self.repo, "update-index", "--add", "--cacheinfo", f"160000,{self.info['read_at']},{target}")
        else:
            put(self.repo, target, "a tracked file\n")
            git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", f"chore: {kind}")
        self.rebuild_work()
        return target

    def place_yes(self, *extra, env=None):
        done = subprocess.run(
            [sys.executable, os.path.join(fs.SCRIPTS, "place-overlay.py"), "place", "--record", ALLOWING_COMMIT, "--model", MODEL,
             "--work", self.work, "--repo", self.repo, "--branch", "sd/probe", "--subject", SUBJECT, *extra],
            env=env or fs.GIT_ENV, capture_output=True, text=True,
        )
        return done.returncode, json.loads(done.stdout), done.stderr

    def hooks(self):
        folder = os.path.join(self.tmp(), "hooks")
        marker = os.path.join(self.tmp(), "hook-ran")
        for name in ("post-checkout", "reference-transaction", "pre-commit", "post-commit", "post-index-change"):
            put(folder, name, f"#!/bin/sh\necho {name} >> '{marker}'\n")
            os.chmod(os.path.join(folder, name), 0o755)
        git(self.repo, "config", "core.hooksPath", folder)
        return marker

    def test_the_branch_starts_at_read_at_when_head_has_moved(self):
        read_at = self.info["read_at"]
        put(self.repo, "CLAUDE.md", "# rewritten\n")
        git(self.repo, "commit", "-q", "-am", "chore: rewrite")
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        self.assertEqual(git(self.repo, "rev-parse", "sd/probe~1"), read_at)
        self.assertIn("Use Laravel facades", git(self.repo, "show", "sd/probe:CLAUDE.md"))

    def test_no_hook_runs_and_the_checkout_is_untouched(self):
        marker = self.hooks()
        put(self.repo, "CLAUDE.md", "an uncommitted edit\n")
        index = os.path.join(self.repo, ".git", "index")
        before = (read_bytes(index), os.stat(index).st_mtime_ns, git(self.repo, "rev-parse", "HEAD"), git(self.repo, "symbolic-ref", "HEAD"))
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        self.assertFalse(os.path.exists(marker), read_bytes(marker) if os.path.exists(marker) else "")
        after = (read_bytes(index), os.stat(index).st_mtime_ns, git(self.repo, "rev-parse", "HEAD"), git(self.repo, "symbolic-ref", "HEAD"))
        self.assertEqual(after, before)
        self.assertEqual(read(self.repo, "CLAUDE.md"), "an uncommitted edit\n")
        self.assertFalse(os.path.exists(os.path.join(self.repo, ".git", "worktrees")))

    def test_no_temporary_file_is_left_behind(self):
        scratch = self.tmp()
        code, out, _ = self.place_yes(env={**fs.GIT_ENV, "TMPDIR": scratch})
        self.assertEqual(code, 0, out)
        self.assertEqual(os.listdir(scratch), [])

    def test_a_symlink_file_or_gitlink_in_the_way_at_read_at_stops(self):
        for kind in ("ai-file", "ai-symlink", "rules-file", "overlay-symlink", "report-symlink", "overlay-gitlink"):
            with self.subTest(kind=kind):
                self.setUp()
                target = self.commit_hazard(kind)
                refs = git(self.repo, "for-each-ref")
                code, out, err = self.place_yes()
                self.assertEqual((code, out["result"]), (1, "stop"), out)
                self.assertIn(target, out["reason"])
                self.assertNotIn("Traceback", err)
                self.assertEqual(git(self.repo, "for-each-ref"), refs)
                self.assertEqual(len(git(self.repo, "worktree", "list").splitlines()), 1)

    def test_a_committed_regular_overlay_at_read_at_is_replaced(self):
        put(self.repo, ".ai/kanon.yml", "mode: canon-first\n")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "chore: overlay")
        self.rebuild_work()
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        self.assertEqual(git(self.repo, "show", "sd/probe:.ai/kanon.yml"), read(self.work, ".ai/kanon.yml").strip())

    def commit_overlay(self, text):
        put(self.repo, ".ai/kanon.yml", text)
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "chore: overlay")
        self.rebuild_work()

    def test_a_runtime_key_of_the_committed_overlay_survives_a_rerun_bare_or_quoted(self):
        for n, written in enumerate(("octane-swoole", '"octane-swoole"', "'octane-swoole'")):
            with self.subTest(written=written):
                self.commit_overlay(f"mode: canon-first\nruntime: {written}\n")
                self.assertNotIn("runtime", read(self.work, ".ai/kanon.yml"))
                code, out, _ = self.place_yes("--branch", f"sd/q{n}")
                self.assertEqual((code, out["result"]), (0, "placed"), out)
                placed = git(self.repo, "show", f"sd/q{n}:.ai/kanon.yml")
                self.assertEqual([l for l in placed.splitlines() if l.startswith("runtime")], ["runtime: octane-swoole"])
                self.assertNotIn("runtime", read(self.work, ".ai/kanon.yml"))
                code, again, _ = self.place_yes("--branch", f"sd/q{n}")
                self.assertEqual(again["result"], "already-placed", again)

    def test_a_runtime_key_in_the_work_overlay_is_not_replaced(self):
        self.commit_overlay("mode: canon-first\nruntime: octane-swoole\n")
        put(self.work, ".ai/kanon.yml", read(self.work, ".ai/kanon.yml").rstrip("\n") + "\nruntime: octane-roadrunner\n")
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        placed = git(self.repo, "show", "sd/probe:.ai/kanon.yml")
        self.assertEqual([l for l in placed.splitlines() if l.startswith("runtime")], ["runtime: octane-roadrunner"])

    def test_a_committed_runtime_that_cannot_be_read_stops_and_makes_no_branch(self):
        for text in ("mode: canon-first\nruntime: octane-swoole # mine\n", "mode: canon-first\nruntime: swoole\n"):
            with self.subTest(text=text):
                self.commit_overlay(text)
                code, out, _ = self.place_yes()
                self.assertEqual((code, out["result"]), (1, "stop"), out)
                self.assertIn("runtime", out["reason"])
                self.assertNotEqual(git(self.repo, "branch", "--list", "sd/probe"), "sd/probe")

    def test_an_unreadable_committed_overlay_without_a_runtime_line_is_replaced_as_before(self):
        self.commit_overlay("mode: canon-first\nnot a key value line\n")
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        self.assertEqual(git(self.repo, "show", "sd/probe:.ai/kanon.yml"), read(self.work, ".ai/kanon.yml").strip())

    def test_database_keys_of_the_committed_overlay_survive_a_rerun_with_the_list_in_order(self):
        self.commit_overlay("mode: canon-first\ndatabase: \"postgresql\"\nsmall_tables:\n  - zeta\n  # c\n  - 'on'\n  - 'a$b'\n  - public.alpha\n")
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        placed = git(self.repo, "show", "sd/probe:.ai/kanon.yml")
        parsed = load_script("check-overlay.py").parse_kanon_yml(placed)
        self.assertEqual(parsed["database"], "postgresql")
        self.assertEqual(parsed["small_tables"], ["zeta", "on", "a$b", "public.alpha"])
        self.assertNotIn("runtime", parsed)
        code, again, _ = self.place_yes()
        self.assertEqual(again["result"], "already-placed", again)

    def test_a_kanon_sha_of_the_committed_overlay_survives_a_rerun_in_quotes(self):
        sha = "0123456789abcdef0123456789abcdef01234567"
        self.commit_overlay(f"mode: canon-first\nkanon_sha: \"{sha}\"\n")
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        placed = git(self.repo, "show", "sd/probe:.ai/kanon.yml")
        self.assertEqual([l for l in placed.splitlines() if l.startswith("kanon_sha")], [f"kanon_sha: '{sha}'"])
        self.assertEqual(load_script("check-overlay.py").parse_kanon_yml(placed)["kanon_sha"], sha)
        code, again, _ = self.place_yes()
        self.assertEqual(again["result"], "already-placed", again)

    def test_each_owner_key_is_kept_unless_the_work_overlay_sets_it(self):
        self.commit_overlay("mode: canon-first\nruntime: octane-swoole\ndatabase: mysql\nsmall_tables:\n  - plans\n")
        put(self.work, ".ai/kanon.yml", read(self.work, ".ai/kanon.yml").rstrip("\n") + "\nruntime: octane-roadrunner\n")
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        parsed = load_script("check-overlay.py").parse_kanon_yml(git(self.repo, "show", "sd/probe:.ai/kanon.yml"))
        self.assertEqual((parsed["runtime"], parsed["database"], parsed["small_tables"]), ("octane-roadrunner", "mysql", ["plans"]))

    def test_a_committed_database_key_that_cannot_be_read_stops_and_makes_no_branch(self):
        for text, key in (
            ("mode: canon-first\ndatabase: sqlite\n", "database"),
            ("mode: canon-first\ndatabase: mysql # mine\n", "database"),
            ("mode: canon-first\nsmall_tables:\n  - a b\n", "small_tables"),
            ("mode: canon-first\nsmall_tables: [plans]\n", "small_tables"),
            ("mode: canon-first\nkanon_sha: 0123456789abcdef0123456789abcdef01234567\n", "kanon_sha"),
        ):
            with self.subTest(text=text):
                self.commit_overlay(text)
                code, out, _ = self.place_yes()
                self.assertEqual((code, out["result"]), (1, "stop"), out)
                self.assertIn(key, out["reason"])
                self.assertNotEqual(git(self.repo, "branch", "--list", "sd/probe"), "sd/probe")

    def test_an_unreadable_committed_key_stops_without_a_traceback_when_the_branch_exists(self):
        self.commit_overlay("mode: canon-first\ndatabase: sqlite\n")
        git(self.repo, "branch", "sd/probe")
        code, out, err = self.place_yes()
        self.assertEqual((code, out["result"]), (1, "stop"), out)
        self.assertNotIn("Traceback", err)

    def test_a_symlink_overlay_gets_its_own_message_before_the_runtime_check(self):
        os.makedirs(os.path.join(self.repo, ".ai"), exist_ok=True)
        os.symlink("runtime: octane-swoole # x", os.path.join(self.repo, ".ai", "kanon.yml"))
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "chore: symlinked overlay")
        self.rebuild_work()
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (1, "stop"), out)
        self.assertIn("symlink", out["reason"])
        self.assertNotIn("cannot be read", out["reason"])

    def test_a_placed_file_already_identical_at_read_at_is_not_a_change(self):
        for rel in (".ai/kanon.yml", ".ai/rules/project/testing.md"):
            put(self.repo, rel, read(self.work, rel))
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "chore: overlay already there")
        self.rebuild_work()
        # The committed rule file is an instruction file at Read at, so the report accounts for it.
        report = read(self.work, "standards-report.md")
        put(self.work, "standards-report.md", report.replace("- AGENTS.md\n", "- AGENTS.md\n- .ai/rules/project/testing.md\n", 1))
        for rel in (".ai/kanon.yml", ".ai/rules/project/testing.md"):
            self.assertEqual(read_bytes(os.path.join(self.work, rel)), read_bytes(os.path.join(self.repo, rel)))
        code, out, _ = self.place_yes()
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        changed = git(self.repo, "diff-tree", "--no-commit-id", "--name-only", "-r", "sd/probe").splitlines()
        self.assertEqual(changed, [".ai/standards-report.md"])

    def test_a_changed_path_that_is_not_a_placed_file_stops(self):
        module = fs.load_script("place-overlay.py")
        real = module.git

        def with_extra_path(repo, *args, **kwargs):
            done = real(repo, *args, **kwargs)
            if args[0] == "diff-tree":
                done.stdout += b"app/Backdoor.php\0"
            return done

        out = io.StringIO()
        with mock.patch.object(module, "git", side_effect=with_extra_path), \
                mock.patch.dict(os.environ, fs.GIT_ENV), contextlib.redirect_stdout(out):
            code = module.main([
                "place", "--record", ALLOWING_COMMIT, "--model", MODEL, "--work", self.work, "--repo", self.repo, "--branch", "sd/probe", "--subject", SUBJECT,
            ])
        result = json.loads(out.getvalue())
        self.assertEqual((code, result["result"]), (1, "stop"))
        self.assertIn("app/Backdoor.php", result["reason"])
        self.assertEqual(git(self.repo, "branch", "--list", "sd/probe"), "")

    def test_an_os_error_prints_one_json_object_and_leaves_no_branch(self):
        module = fs.load_script("place-overlay.py")
        out = io.StringIO()
        with mock.patch.object(module, "read_bytes", side_effect=PermissionError("denied")), \
                mock.patch.dict(os.environ, fs.GIT_ENV), contextlib.redirect_stdout(out):
            code = module.main([
                "place", "--record", ALLOWING_COMMIT, "--model", MODEL, "--work", self.work, "--repo", self.repo, "--branch", "sd/probe", "--subject", SUBJECT,
            ])
        self.assertEqual(code, 1)
        result = json.loads(out.getvalue())
        self.assertIn("denied", result["reason"])
        self.assertEqual(git(self.repo, "branch", "--list", "sd/probe"), "")


class PlaceRefuses(Placement):
    def test_a_failing_overlay_check_refuses_and_writes_nothing(self):
        put(self.work, ".ai/kanon.yml", read(self.work, ".ai/kanon.yml").replace("effect: adopt", "effect: enable", 1))
        before = snapshot(self.repo)
        for record in (ALLOWING, ALLOWING_COMMIT):
            code, out = self.place(record)
            self.assertEqual((code, out["result"]), (1, "stop"))
            self.assertTrue(out["problems"])
        self.assertEqual(snapshot(self.repo), before)

    def test_a_forbidding_record_stops_on_the_policy_fields_and_writes_nothing(self):
        before = snapshot(self.repo)
        code, out = self.place(FORBIDDING)
        self.assertEqual((code, out["result"]), (1, "stop"))
        self.assertEqual([b["field"] for b in out["blocking"]], ["ai_allowed", "code_leaves_machine"])
        self.assertEqual(snapshot(self.repo), before)

    def test_a_kanon_root_inside_the_work_folder_is_refused(self):
        root = os.path.join(self.work, "kanon-copy")
        for rel in ("kanon/catalog", "kanon/laravel-kanon/references", "kanon/symfony-kanon/references", "kanon/php-kanon/references", "kanon/nextjs-kanon/references"):
            shutil.copytree(os.path.join(REPO_ROOT, rel), os.path.join(root, rel))
        before = snapshot(self.repo)
        code, out, err = run_script(
            "place-overlay.py", "place", "--record", ALLOWING_COMMIT, "--model", MODEL, "--work", self.work, "--repo", self.repo,
            "--kanon-root", root,
        )
        self.assertEqual(code, 2, out)
        self.assertIn("inside", err)
        self.assertEqual(snapshot(self.repo), before)

    def test_a_missing_record_stops(self):
        code, out = self.place(os.path.join(self.tmp(), "none.md"))
        self.assertEqual((code, out["result"]), (1, "stop"))

    def test_a_branch_is_never_made_for_a_forbidding_record(self):
        self.place(FORBIDDING)
        self.assertEqual(git(self.repo, "branch", "--list", "standards-discovery/*"), "")


class LoadCommandIsAbsolute(Placement):
    def printed_command(self, cwd, record, work, repo, *extra):
        code, out, err = run_script(
            "place-overlay.py", "place", "--record", record, "--model", MODEL, "--work", work, "--repo", repo, *extra, cwd=cwd,
        )
        self.assertEqual(code, 0, (out, err))
        text = json.loads(out)["next"]
        return shlex.split(text.split("run: ", 1)[1])

    def test_the_load_command_names_absolute_paths_for_relative_arguments(self):
        base = self.tmp()
        record = os.path.join(base, "record.md")
        shutil.copy(ALLOWING, record)
        work = os.path.join(base, "work-copy")
        shutil.copytree(self.work, work)
        shutil.move(self.repo, os.path.join(base, "client"))
        words = self.printed_command(base, "record.md", "work-copy", "client")
        base = os.path.realpath(base)
        for flag in ("--record", "--work", "--repo"):
            value = words[words.index(flag) + 1]
            self.assertTrue(os.path.isabs(value), (flag, value))
        self.assertEqual(os.path.realpath(words[words.index("--work") + 1]), os.path.join(base, "work-copy"))
        self.assertEqual(os.path.realpath(words[words.index("--repo") + 1]), os.path.join(base, "client"))
        self.assertEqual(os.path.realpath(words[words.index("--record") + 1]), os.path.join(base, "record.md"))
        self.assertTrue(os.path.isabs(words[1]))

    def test_the_printed_command_runs_and_loads_the_overlay(self):
        words = self.printed_command(self.tmp(), ALLOWING, self.work, self.repo)
        done = subprocess.run(words, env=fs.GIT_ENV, capture_output=True, text=True, cwd=self.tmp())
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(json.loads(done.stdout)["result"], "loaded")

    def test_a_kanon_root_and_a_tool_given_to_place_are_passed_on(self):
        root = self.tmp()
        for rel in ("kanon/catalog", "kanon/laravel-kanon/references", "kanon/symfony-kanon/references", "kanon/php-kanon/references", "kanon/nextjs-kanon/references"):
            shutil.copytree(os.path.join(REPO_ROOT, rel), os.path.join(root, rel))
        words = self.printed_command(self.tmp(), ALLOWING, self.work, self.repo, "--kanon-root", root, "--tool", "claude-code")
        self.assertEqual(words[words.index("--kanon-root") + 1], os.path.abspath(root))


class BuildFolderIsNeverPlaced(Placement):
    """The agent's own helper files live in <work>/_build/. Neither place nor load copies it, and the check ignores it."""

    def add_build_files(self):
        put(self.work, "_build/gen.py", "print('helper')\n")
        put(self.work, "_build/.ai/kanon.yml", "mode: canon-first\n")
        put(self.work, "_build/.ai/rules/project/stray.md", "---\npaths:\n  - \"x\"\n---\n# stray\n")
        put(self.work, "_build/standards-report.md", "not the report\n")
        put(self.work, "_build/notes/g1.md", "app/A.php:1 \"x\" convention\n")

    def test_the_check_ignores_the_folder(self):
        self.add_build_files()
        code, out = run_json("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", REPO_ROOT)
        self.assertEqual((code, out["result"]), (0, "ok"), out)

    def test_place_on_a_branch_commits_none_of_it(self):
        self.add_build_files()
        code, out = self.place(ALLOWING_COMMIT, *NAMED)
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        self.assertEqual(out["files"], OVERLAY_FILES)
        tree = git(self.repo, "ls-tree", "-r", "--name-only", BRANCH).splitlines()
        self.assertFalse([path for path in tree if "_build" in path or path.endswith("stray.md")], tree)
        self.assertEqual(git(self.repo, "show", f"{BRANCH}:.ai/kanon.yml"), read(self.work, ".ai/kanon.yml").strip())

    def test_load_copies_none_of_it(self):
        self.add_build_files()
        code, out = self.load()
        self.assertEqual((code, out["result"]), (0, "loaded"), out)
        self.assertEqual(sorted(out["files"]), [".ai/kanon.yml", ".ai/rules/project/testing.md"])
        found = sorted(
            os.path.relpath(os.path.join(folder, name), self.repo)
            for folder, _, names in os.walk(os.path.join(self.repo, ".ai")) for name in names
        )
        self.assertEqual(found, [".ai/kanon.yml", ".ai/rules/project/testing.md"])
        self.assertFalse(os.path.exists(os.path.join(self.repo, "_build")))
        self.assertEqual(self.status(self.repo), "")

    def test_the_work_folder_is_unchanged_by_place_and_load(self):
        self.add_build_files()
        before = snapshot(self.work)
        self.place()
        self.load()
        self.assertEqual(snapshot(self.work), before)


class Load(Placement):
    def linked_worktree(self):
        path = os.path.join(self.tmp(), "linked")
        git(self.repo, "worktree", "add", "-q", "--detach", path, "HEAD")
        return path

    def exclude_lines(self):
        path = git(self.repo, "rev-parse", "--path-format=absolute", "--git-path", "info/exclude")
        return [line for line in read("/", path).splitlines() if line.strip() and not line.startswith("#")]

    def test_in_a_linked_worktree_the_files_land_and_status_stays_empty(self):
        linked = self.linked_worktree()
        code, out = self.load(repo=linked)
        self.assertEqual((code, out["result"]), (0, "loaded"))
        self.assertEqual(read(linked, ".ai/kanon.yml"), read(self.work, ".ai/kanon.yml"))
        self.assertEqual(read(linked, ".ai/rules/project/testing.md"), read(self.work, ".ai/rules/project/testing.md"))
        self.assertEqual(self.exclude_lines(), ["/.ai/kanon.yml", "/.ai/rules/project/"])
        self.assertEqual(self.status(linked), "")

    def test_a_second_run_changes_nothing(self):
        linked = self.linked_worktree()
        self.load(repo=linked)
        exclude = self.exclude_lines()
        code, out = self.load(repo=linked)
        self.assertEqual(code, 0)
        self.assertEqual(self.exclude_lines(), exclude)
        self.assertEqual(self.status(linked), "")
        self.assertEqual(read(linked, ".ai/kanon.yml"), read(self.work, ".ai/kanon.yml"))

    def test_load_in_a_plain_checkout_also_leaves_status_empty(self):
        code, out = self.load()
        self.assertEqual(code, 0)
        self.assertEqual(self.status(self.repo), "")
        self.assertEqual(self.exclude_lines(), ["/.ai/kanon.yml", "/.ai/rules/project/"])

    def test_an_exclude_file_without_a_final_newline_keeps_its_lines(self):
        path = git(self.repo, "rev-parse", "--path-format=absolute", "--git-path", "info/exclude")
        put("/", path, "*.log")
        self.load()
        self.assertEqual(self.exclude_lines(), ["*.log", "/.ai/kanon.yml", "/.ai/rules/project/"])

    def test_a_tracked_kanon_yml_stops(self):
        put(self.repo, ".ai/kanon.yml", "mode: canon-first\n")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "track the overlay")
        before = snapshot(self.repo)
        code, out = self.load()
        self.assertEqual((code, out["result"]), (1, "stop"))
        self.assertIn(".ai/kanon.yml", out["reason"])
        self.assertEqual(snapshot(self.repo), before)

    def test_a_symlinked_exclude_file_or_folder_stops_before_any_write(self):
        for target in ("info/exclude", "info"):
            with self.subTest(target=target):
                self.setUp()
                outside = os.path.join(self.tmp(), "outside")
                path = os.path.join(self.repo, ".git", target)
                if target == "info":
                    shutil.copytree(path, outside)
                    shutil.rmtree(path)
                else:
                    shutil.copyfile(path, outside)
                    os.remove(path)
                os.symlink(outside, path)
                before = snapshot(self.repo)
                outside_before = snapshot(os.path.dirname(outside))
                code, out = self.load()
                self.assertEqual((code, out["result"]), (1, "stop"), out)
                self.assertIn("symlink", out["reason"])
                self.assertEqual(snapshot(self.repo), before)
                self.assertEqual(snapshot(os.path.dirname(outside)), outside_before)

    def test_load_never_reads_the_index(self):
        put(self.repo, ".git/index", b"not an index")
        code, out = self.load()
        self.assertEqual((code, out["result"]), (0, "loaded"), out)

    def test_a_tracked_rule_file_stops(self):
        put(self.repo, ".ai/rules/project/testing.md", "---\npaths:\n  - x\n---\n")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "track a rule")
        self.assertEqual(self.load()[0], 1)

    def test_an_untracked_overlay_with_other_content_stops_before_any_write(self):
        put(self.repo, ".ai/kanon.yml", "mode: canon-first\n")
        before = snapshot(self.repo)
        code, out = self.load()
        self.assertEqual((code, out["result"]), (1, "stop"))
        self.assertIn(".ai/kanon.yml", out["reason"])
        self.assertEqual(snapshot(self.repo), before)

    def test_an_untracked_rule_file_with_other_content_stops(self):
        put(self.repo, ".ai/rules/project/testing.md", "---\npaths:\n  - x\n---\n")
        before = snapshot(self.repo)
        self.assertEqual(self.load()[0], 1)
        self.assertEqual(snapshot(self.repo), before)

    def test_an_untracked_file_named_ai_stops_before_any_write(self):
        put(self.repo, ".ai", "a file, not a folder\n")
        before = snapshot(self.repo)
        code, out = self.load()
        self.assertEqual((code, out["result"]), (1, "stop"))
        self.assertEqual(snapshot(self.repo), before)

    def test_an_untracked_copy_with_the_same_content_loads(self):
        put(self.repo, ".ai/kanon.yml", read(self.work, ".ai/kanon.yml"))
        self.assertEqual(self.load()[0], 0)

    def test_a_record_that_allows_commits_stops(self):
        before = snapshot(self.repo)
        code, out = self.load(ALLOWING_COMMIT)
        self.assertEqual((code, out["result"]), (1, "stop"))
        self.assertIn("commit_ai_files", out["reason"])
        self.assertEqual(snapshot(self.repo), before)

    def test_a_forbidding_record_stops(self):
        before = snapshot(self.repo)
        self.assertEqual(self.load(FORBIDDING)[0], 1)
        self.assertEqual(snapshot(self.repo), before)

    def test_a_failing_overlay_check_refuses_to_load(self):
        put(self.work, ".ai/kanon.yml", "mode: project-first\noverlay:\n  - id: ORCH-099\n    effect: adopt\n    evidence:\n      - CLAUDE.md:7\n")
        before = snapshot(self.repo)
        self.assertEqual(self.load()[0], 1)
        self.assertEqual(snapshot(self.repo), before)


class NextjsPlacement(TempDirs):
    def setUp(self):
        self.repo, self.info = self.nextjs_client()
        self.work = self.nextjs_work_for(self.repo, self.info)

    def place(self, record, *extra):
        return run_json("place-overlay.py", "place", "--record", record, "--model", MODEL, "--work", self.work, "--repo", self.repo, *extra)

    def test_a_no_record_keeps_the_overlay_in_the_brain_and_writes_nothing(self):
        before = snapshot(self.repo)
        code, out = self.place(ALLOWING)
        self.assertEqual((code, out["result"]), (0, "kept-in-brain"), out)
        self.assertEqual(snapshot(self.repo), before)

    def test_a_yes_record_commits_the_overlay_and_the_report_on_a_branch(self):
        head = git(self.repo, "rev-parse", "HEAD")
        code, out = self.place(ALLOWING_COMMIT, *NAMED)
        self.assertEqual((code, out["result"]), (0, "placed"), out)
        changed = git(self.repo, "diff-tree", "--no-commit-id", "--name-only", "-r", BRANCH).splitlines()
        self.assertEqual(sorted(changed), [".ai/kanon.yml", ".ai/standards-report.md"])
        self.assertEqual(git(self.repo, "rev-parse", f"{BRANCH}~1"), head)
        self.assertEqual(git(self.repo, "show", f"{BRANCH}:.ai/kanon.yml"), read(self.work, ".ai/kanon.yml").strip())

    def test_an_overlay_that_names_an_add_on_the_project_lacks_is_not_placed(self):
        put(self.work, ".ai/kanon.yml", read(self.work, ".ai/kanon.yml") + "  - id: SENTRY-001\n    effect: adopt\n    evidence:\n      - tsconfig.json:3\n")
        before = snapshot(self.repo)
        code, out = self.place(ALLOWING_COMMIT, *NAMED)
        self.assertEqual(code, 1, out)
        self.assertEqual(snapshot(self.repo), before)


if __name__ == "__main__":
    unittest.main()
