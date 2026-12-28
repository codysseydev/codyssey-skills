"""No script changes a timestamp under the client's .git folder.

A run on a client repo must leave `.git` as it found it: a tool that watches the folder, or a build that
compares mtimes, would see a change. The scripts run in the order SKILL.md gives, with a record that
says `commit_ai_files: no`, on a fresh clone of the fixture. A command the agent runs by hand is covered by
SKILL.md's rule to use `git --no-optional-locks`, not by this test.
"""
import json
import os
import subprocess
import time
import unittest
from unittest import mock

import fixture_support as fs
from fixture_support import MODEL, RECORDS, REPO_ROOT, TempDirs, put, run_script

ALLOWING = os.path.join(RECORDS, "allowing.md")


def git_mtimes(repo):
    """{path under .git: (mtime_ns, size or None for a folder)} for the .git folder itself and everything in it."""
    root = os.path.join(repo, ".git")
    seen = {}
    for folder, dirs, files in os.walk(root):
        for name in ["."] + dirs + files:
            path = folder if name == "." else os.path.join(folder, name)
            stat = os.lstat(path)
            seen[os.path.relpath(path, root)] = (stat.st_mtime_ns, None if os.path.isdir(path) and not os.path.islink(path) else stat.st_size)
    return seen


def changed_paths(before, after):
    return sorted(path for path in set(before) | set(after) if before.get(path) != after.get(path))


class GitFolderKeepsItsTimestamps(TempDirs):
    def fresh_clone(self):
        source, info = self.client()
        clone = os.path.join(self.tmp(), "fresh-clone")
        subprocess.run(["git", "clone", "-q", source, clone], env=fs.GIT_ENV, check=True, capture_output=True)
        subprocess.run(["git", "-C", clone, "branch", "feature/ORD-12-cancel-refund", "origin/feature/ORD-12-cancel-refund"], env=fs.GIT_ENV, check=True, capture_output=True)
        subprocess.run(["git", "-C", clone, "config", "user.name", "t"], env=fs.GIT_ENV, check=True)
        subprocess.run(["git", "-C", clone, "config", "user.email", "t@example.com"], env=fs.GIT_ENV, check=True)
        return clone, info

    def test_no_script_changes_an_mtime_under_dot_git(self):
        clone, info = self.fresh_clone()
        # The mark comes before any script runs. The work folder is built by the first check-policy and inventory
        # runs, so a write in those runs must show up too.
        time.sleep(0.05)
        before = git_mtimes(clone)
        work = self.work_for(clone, info, ALLOWING, fresh=True)
        steps = []

        def step(name, *args):
            code, out, err = run_script(*args)
            steps.append((name, code))
            self.assertEqual(code, 0, (name, out, err))
            return out

        policy = step("check-policy", "check-policy.py", "--record", ALLOWING, "--repo", clone, "--model", MODEL)
        put(work, "policy.json", policy)
        inventory = step("inventory", "inventory.py", "--policy", os.path.join(work, "policy.json"), "--repo", clone)
        put(work, "inventory.json", inventory)
        digest = step("catalog-digest", "catalog-digest.py", "--framework", "laravel", "--kanon-root", REPO_ROOT, "--work", work, "--repo", clone)
        self.assertIn("ORCH-011", digest)
        checked = step("check-overlay", "check-overlay.py", "--work", work, "--repo", clone, "--kanon-root", REPO_ROOT)
        self.assertEqual(json.loads(checked)["result"], "ok")
        placed = step(
            "place", "place-overlay.py", "place", "--record", ALLOWING, "--model", MODEL, "--work", work, "--repo", clone,
            "--kanon-root", REPO_ROOT,
        )
        self.assertEqual(json.loads(placed)["result"], "kept-in-brain")
        self.assertEqual([name for name, _ in steps], ["check-policy", "inventory", "catalog-digest", "check-overlay", "place"])

        self.assertEqual(changed_paths(before, git_mtimes(clone)), [], "these paths under .git changed (the .git folder itself is `.`)")

    def test_a_write_in_the_first_inventory_run_is_seen(self):
        """Guards the mark's position: a write during the run that builds the work folder fails the comparison."""
        clone, info = self.fresh_clone()
        original = fs.run_script
        state = {"runs": 0}

        def writing(name, *args, **kwargs):
            result = original(name, *args, **kwargs)
            if name == "inventory.py" and state["runs"] == 0:
                state["runs"] += 1
                head = os.path.join(clone, ".git", "HEAD")
                stamp = os.lstat(head).st_mtime_ns + 1_000_000_000
                os.utime(head, ns=(stamp, stamp))
            return result

        time.sleep(0.05)
        before = git_mtimes(clone)
        with mock.patch.object(fs, "run_script", writing):
            self.work_for(clone, info, ALLOWING, fresh=True)
        self.assertEqual(state["runs"], 1)
        self.assertEqual(changed_paths(before, git_mtimes(clone)), ["HEAD"])

    def test_the_mark_sees_a_change(self):
        """Guards the test above: a write under .git, even a new file, shows up in the comparison."""
        clone, _ = self.fresh_clone()
        before = git_mtimes(clone)
        time.sleep(0.05)
        os.utime(os.path.join(clone, ".git", "HEAD"))
        self.assertIn("HEAD", [p for p in git_mtimes(clone) if git_mtimes(clone)[p] != before.get(p)])
        put(os.path.join(clone, ".git"), "stray", "x")
        self.assertIn(".", [p for p in git_mtimes(clone) if git_mtimes(clone)[p] != before.get(p)])


if __name__ == "__main__":
    unittest.main()
