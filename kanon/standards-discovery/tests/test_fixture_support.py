"""The shared test helpers: what a snapshot sees, when the policy check and the inventory run again, and that no test changes an original fixture repository."""
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fixture_support as fs  # noqa: E402

ALLOWING = os.path.join(fs.RECORDS, "allowing.md")


class Snapshot(fs.TempDirs):
    def test_an_empty_folder_and_links_to_two_folders_all_differ(self):
        root = self.tmp()
        for name in ("one", "two"):
            os.mkdir(os.path.join(root, name))
        path = os.path.join(root, ".github")
        os.mkdir(path)
        seen = [fs.snapshot(root)]
        os.rmdir(path)
        for target in ("one", "two"):
            os.symlink(target, path)
            os.utime(path, ns=(0, 0), follow_symlinks=False)
            seen.append(fs.snapshot(root))
            os.remove(path)
        self.assertEqual([one == other for one, other in ((seen[0], seen[1]), (seen[0], seen[2]), (seen[1], seen[2]))], [False] * 3)


class PolicyAndInventory(fs.TempDirs):
    def runs(self, repo, **options):
        with mock.patch.object(fs, "run_script", side_effect=fs.run_script) as run:
            fs.policy_and_inventory(ALLOWING, repo, **options)
        return [call.args[0] for call in run.call_args_list]

    def test_the_scripts_run_again_for_a_changed_repository_and_when_asked(self):
        repo, _ = self.client()
        both = ["check-policy.py", "inventory.py"]
        os.mkdir(os.path.join(repo, ".github"))
        self.assertEqual(self.runs(repo), both)
        self.assertEqual(self.runs(repo), [])
        self.assertEqual(self.runs(repo, fresh=True), both)
        os.rmdir(os.path.join(repo, ".github"))
        os.symlink("app", os.path.join(repo, ".github"))
        self.assertEqual(self.runs(repo), both)


class Originals(fs.TempDirs):
    def test_a_write_to_an_original_fails_the_test_class_and_no_later_copy_has_it(self):
        class Careless(fs.TempDirs):
            def test_write(self):
                self.client()
                fs.put(fs._templates[fs.build_client][0], "stray.txt", "x")

        result = unittest.TestResult()
        unittest.defaultTestLoader.loadTestsFromTestCase(Careless).run(result)
        self.assertFalse(result.wasSuccessful())
        [(where, why)] = result.errors
        self.assertIn("tearDownClass", str(where))
        self.assertRegex(why, r"a test wrote to the original fixture repository, not to its copy: \S+/repo/stray\.txt\n")
        repo, _ = self.client()
        self.assertFalse(os.path.exists(os.path.join(repo, "stray.txt")))


if __name__ == "__main__":
    unittest.main()
