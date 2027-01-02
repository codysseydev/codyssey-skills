import json, os, shutil, subprocess, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "scripts", "bootstrap.py")
# No background git maintenance in the test repositories, see tests/gitconfig.
os.environ["GIT_CONFIG_GLOBAL"] = os.path.join(HERE, "..", "..", "..", "tests", "gitconfig")
# bootstrap.py commits with the identity of whoever runs it, and that config file has none.
os.environ.update(GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.com", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@example.com")

FAKE_BRAIN = '''
import argparse, os, subprocess
ap = argparse.ArgumentParser()
for a in ("name", "slug", "pitch", "target", "date"):
    ap.add_argument("--" + a)
a = ap.parse_args()
os.makedirs(os.path.join(a.target, "Architecture"))
open(os.path.join(a.target, ".gitignore"), "w").write("__pycache__/\\n")
open(os.path.join(a.target, "README.md"), "w").write(a.name + "\\n")
subprocess.run(["git", "init", "-q", "-b", "main"], cwd=a.target, check=True)
subprocess.run(["git", "add", "-A"], cwd=a.target, check=True)
subprocess.run(["git", "-c", "user.email=t@e.x", "-c", "user.name=t", "commit", "-q", "-m", "init"], cwd=a.target, check=True)
'''

FAKE_PACK = '''
import argparse, os, subprocess
ap = argparse.ArgumentParser()
for a in ("name", "slug", "pitch", "target", "date", "modules", "namespace"):
    ap.add_argument("--" + a)
ap.add_argument("--no-git", action="store_true")
a = ap.parse_args()
os.makedirs(os.path.join(a.target, ".factory"))
open(os.path.join(a.target, ".factory", "recipe.yml"), "w").write(
    "version: 1\\nchecks:\\n  - name: modules\\n    run: echo %s\\n" % (a.modules or "none"))
subprocess.run(["git", "init", "-q", "-b", "main"], cwd=a.target, check=True)
subprocess.run(["git", "add", "-A"], cwd=a.target, check=True)
subprocess.run(["git", "-c", "user.email=t@e.x", "-c", "user.name=t", "commit", "-q", "-m", "init"], cwd=a.target, check=True)
'''


def fake(tmp, name, body):
    d = os.path.join(tmp, name)
    os.makedirs(os.path.join(d, "scripts"))
    with open(os.path.join(d, "scripts", "new-brain.py" if name == "brain" else "new-repo.py"), "w") as f:
        f.write(body)
    return d


class BootstrapTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="bootstrap-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.brain_tpl = fake(self.tmp, "brain", FAKE_BRAIN)
        self.pack = fake(self.tmp, "pack", FAKE_PACK)
        self.root = os.path.join(self.tmp, "root")

    def run_it(self, *extra, slug="acme-app"):
        return subprocess.run([sys.executable, SCRIPT, "--name", "Acme App", "--slug", slug, "--pitch", "x",
                               "--modules", "Billing,Catalog", "--root", self.root, "--brain-template", self.brain_tpl,
                               "--pack", self.pack, *extra], capture_output=True, text=True)

    def test_creates_both_and_proves(self):
        p = self.run_it("--dry-run")
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        report = json.loads(p.stdout)
        self.assertTrue(report["passed"] and report["evidence"]["passed"])
        self.assertEqual(report["evidence"]["steps"][0]["output_tail"].strip(), "Billing,Catalog")
        gi = open(os.path.join(self.root, "acme-app-docs", ".gitignore")).read()
        self.assertIn(".wb/", gi.split())
        product = open(os.path.join(self.root, "acme-app-docs", "Architecture", "event-model-generator", "product.py")).read()
        self.assertIn("'name': 'Acme App'", product)
        self.assertNotIn("Bike", product)
        j01 = open(os.path.join(self.root, "acme-app-docs", "Architecture", "event-model-generator", "j01.py")).read()
        self.assertIn("lanes=[], slices=[]", j01)
        self.assertIn("Acme App", j01)
        self.assertNotIn("bike", j01.lower())
        repo = os.path.join(self.root, "acme-app")
        playbook = open(os.path.join(repo, ".factory", "playbook.md")).read()
        self.assertEqual([l[3:] for l in playbook.splitlines() if l.startswith("## ")],
                         ["Checks", "Review", "Scaffolding", "Local setup", "Cleanup", "Notes", "Post-merge"])
        self.assertEqual(subprocess.run(["git", "status", "--porcelain"], cwd=repo, capture_output=True, text=True).stdout, "")
        repo_log = subprocess.run(["git", "log", "--format=%s"], cwd=repo, capture_output=True, text=True).stdout.splitlines()
        self.assertEqual(repo_log[0], "Add the factory project file")
        self.assertEqual(report["steps"][-2:], ["playbook written, checked and committed", "recipe proved from a clean clone"])
        self.assertEqual(report["playbook"]["added_sections"][0], "Checks")
        log = subprocess.run(["git", "log", "--oneline"], cwd=os.path.join(self.root, "acme-app-docs"),
                             capture_output=True, text=True).stdout
        self.assertIn("event model journey setup", log)

    def run_stack(self, env, *extra, slug="acme-app", root=None):
        return subprocess.run([sys.executable, SCRIPT, "--name", "Acme App", "--slug", slug, "--pitch", "x",
                               "--modules", "Billing", "--root", root or self.root, "--brain-template", self.brain_tpl,
                               "--dry-run", *extra], capture_output=True, text=True, env=env)

    def test_stack_picks_its_pack(self):
        laravel = fake(self.tmp, "laravel-pack", FAKE_PACK.replace("echo %s", "echo laravel-%s"))
        symfony = fake(self.tmp, "symfony-pack", FAKE_PACK.replace("echo %s", "echo symfony-%s"))
        node = fake(self.tmp, "node-pack", FAKE_PACK.replace("echo %s", "echo node-%s"))
        env = dict(os.environ, FACTORY_LARAVEL_PACK=laravel, FACTORY_SYMFONY_PACK=symfony, FACTORY_NODE_PACK=node)
        for n, (extra, marker) in enumerate((
                (("--stack", "symfony"), "symfony-Billing"),
                (("--stack", "laravel"), "laravel-Billing"),
                (("--stack", "node"), "node-Billing"),
                ((), "laravel-Billing"))):
            with self.subTest(extra=extra):
                p = self.run_stack(env, *extra, root=os.path.join(self.tmp, f"root{n}"))
                self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
                report = json.loads(p.stdout)
                self.assertTrue(report["passed"])
                self.assertEqual(report["evidence"]["steps"][0]["output_tail"].strip(), marker)

    def test_unknown_stack_refused(self):
        p = self.run_stack(dict(os.environ), "--stack", "rails")
        self.assertEqual(p.returncode, 2)
        self.assertFalse(os.path.exists(os.path.join(self.root, "acme-app")))
        self.assertFalse(os.path.exists(os.path.join(self.root, "acme-app-docs")))

    def test_refuses_non_empty_target(self):
        os.makedirs(os.path.join(self.root, "acme-app"))
        open(os.path.join(self.root, "acme-app", "f"), "w").close()
        p = self.run_it()
        self.assertEqual(p.returncode, 2)
        self.assertIn("refusing", p.stderr)
        self.assertFalse(os.path.exists(os.path.join(self.root, "acme-app-docs")))

    def fake_frontend(self, name="frontend-pack", run="echo", marker="frontend"):
        """A pack whose recipe echoes the slug and the modules it was called with."""
        body = FAKE_PACK.replace("echo %s", run + " " + marker + ":%s").replace('(a.modules or "none")', '(a.slug + ":" + a.modules)')
        return fake(self.tmp, name, body)

    def frontend_env(self, frontend):
        backend = fake(self.tmp, "backend-pack", FAKE_PACK.replace("echo %s", "echo backend:%s"))
        return dict(os.environ, FACTORY_LARAVEL_PACK=backend, FACTORY_NEXTJS_PACK=frontend)

    def git(self, repo, *args):
        return subprocess.run(["git", *args], cwd=os.path.join(self.root, repo), check=True,
                              capture_output=True, text=True).stdout.strip()

    def occupy(self, folder):
        """Put a file in <root>/<folder>, so the folder exists and is not empty."""
        path = os.path.join(self.root, folder, "mine.txt")
        os.makedirs(os.path.dirname(path))
        with open(path, "w") as f:
            f.write("mine")
        return path

    def marker(self, evidence):
        return evidence["steps"][0]["output_tail"].strip()

    def test_without_frontend_the_report_is_unchanged(self):
        mine = self.occupy("acme-app-frontend")
        p = self.run_it()
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        report = json.loads(p.stdout)
        self.assertEqual(list(report), ["slug", "brain", "repo", "dry_run", "steps", "passed", "playbook", "evidence", "next"])
        self.assertEqual(report["steps"], ["brain created", "event model journey setup checked and committed", "repo created",
                                           "playbook written, checked and committed", "recipe proved from a clean clone"])
        self.assertEqual(report["next"], "Local only, nothing pushed. Ask the user, then create the private GitHub repos "
                         "acme-app-docs and acme-app with gh and push. "
                         "Run factory-onboard on the repo to confirm the recipe and the playbook and open their PR.")
        self.assertEqual(os.listdir(os.path.dirname(mine)), ["mine.txt"])

    def test_frontend_is_a_third_repo(self):
        p = self.run_stack(self.frontend_env(self.fake_frontend()), "--frontend", "nextjs", "--modules", "Billing,Catalog")
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        report = json.loads(p.stdout)
        self.assertTrue(report["passed"])
        self.assertEqual(sorted(os.listdir(self.root)), ["acme-app", "acme-app-docs", "acme-app-frontend"])
        self.assertEqual(report["repo"], os.path.join(self.root, "acme-app"))
        self.assertEqual(sorted(report["frontend"]), ["evidence", "playbook", "repo"])
        self.assertEqual(report["frontend"]["repo"], os.path.join(self.root, "acme-app-frontend"))
        self.assertEqual(self.marker(report["evidence"]), "backend:Billing,Catalog")
        self.assertEqual(self.marker(report["frontend"]["evidence"]), "frontend:acme-app:Billing,Catalog")
        self.assertEqual(report["steps"], ["brain created", "event model journey setup checked and committed",
                                           "repo created", "frontend repo created",
                                           "playbook written, checked and committed",
                                           "frontend playbook written, checked and committed",
                                           "recipe proved from a clean clone", "frontend recipe proved from a clean clone"])
        self.assertIn("acme-app-docs, acme-app and acme-app-frontend", report["next"])
        for repo, playbook in (("acme-app", report["playbook"]), ("acme-app-frontend", report["frontend"]["playbook"])):
            with self.subTest(repo=repo):
                self.assertEqual(playbook["path"], os.path.join(self.root, repo, ".factory", "playbook.md"))
                self.assertEqual(self.git(repo, "status", "--porcelain"), "")
                self.assertEqual(self.git(repo, "log", "-1", "--format=%s"), "Add the factory project file")

    def test_frontend_pack_flag_wins_over_the_environment(self):
        env = self.frontend_env(self.fake_frontend("env-pack", marker="env"))
        flag = self.fake_frontend("flag-pack", marker="flag")
        p = self.run_stack(env, "--frontend", "nextjs", "--frontend-pack", flag)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        report = json.loads(p.stdout)
        self.assertEqual(self.marker(report["frontend"]["evidence"]), "flag:acme-app:Billing")
        self.assertEqual(self.marker(report["evidence"]), "backend:Billing")

    def test_both_packs_can_be_git_urls(self):
        env = self.frontend_env(self.fake_frontend())
        for name in ("backend-pack", "frontend-pack"):
            for cmd in (["init", "-q", "-b", "main"], ["add", "-A"],
                        ["-c", "user.email=t@e.x", "-c", "user.name=t", "commit", "-q", "-m", "init"]):
                subprocess.run(["git", *cmd], cwd=os.path.join(self.tmp, name), check=True)
        env.update(FACTORY_LARAVEL_PACK="https://packs.invalid/backend-pack", FACTORY_NEXTJS_PACK="https://packs.invalid/frontend-pack",
                   GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0=f"url.file://{self.tmp}/.insteadOf", GIT_CONFIG_VALUE_0="https://packs.invalid/")
        p = self.run_stack(env, "--frontend", "nextjs")
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        report = json.loads(p.stdout)
        self.assertEqual(self.marker(report["evidence"]), "backend:Billing")
        self.assertEqual(self.marker(report["frontend"]["evidence"]), "frontend:acme-app:Billing")

    def test_stack_none_creates_no_backend(self):
        mine = self.occupy("acme-app")
        p = self.run_stack(self.frontend_env(self.fake_frontend()), "--stack", "none", "--frontend", "nextjs")
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        report = json.loads(p.stdout)
        self.assertTrue(report["passed"])
        self.assertIsNone(report["repo"])
        self.assertNotIn("playbook", report)
        self.assertNotIn("evidence", report)
        self.assertEqual(self.marker(report["frontend"]["evidence"]), "frontend:acme-app:Billing")
        self.assertEqual(report["steps"], ["brain created", "event model journey setup checked and committed", "frontend repo created",
                                           "frontend playbook written, checked and committed",
                                           "frontend recipe proved from a clean clone"])
        self.assertIn("acme-app-docs and acme-app-frontend with gh", report["next"])
        self.assertEqual(os.listdir(os.path.dirname(mine)), ["mine.txt"])

    def test_bad_frontend_input_creates_nothing(self):
        frontend = self.fake_frontend()
        env = self.frontend_env(frontend)
        for extra, message in (
                (("--stack", "none"), "--stack none needs --frontend"),
                (("--stack", "none", "--frontend", "nextjs", "--pack", self.pack), "--pack has no use with --stack none"),
                (("--frontend-pack", frontend), "--frontend-pack needs --frontend")):
            with self.subTest(extra=extra):
                p = self.run_stack(env, *extra)
                self.assertEqual(p.returncode, 2, p.stdout + p.stderr)
                self.assertIn(message, p.stderr)
                self.assertFalse(os.path.exists(self.root))

    def test_refuses_non_empty_frontend_target(self):
        mine = self.occupy("acme-app-frontend")
        p = self.run_stack(self.frontend_env(self.fake_frontend()), "--frontend", "nextjs")
        self.assertEqual(p.returncode, 2, p.stdout + p.stderr)
        self.assertIn(os.path.dirname(mine) + " exists and is not empty; refusing", p.stderr)
        self.assertEqual(os.listdir(self.root), ["acme-app-frontend"])
        self.assertEqual(os.listdir(os.path.dirname(mine)), ["mine.txt"])

    def test_failing_frontend_recipe_fails_the_run(self):
        p = self.run_stack(self.frontend_env(self.fake_frontend(run="false")), "--frontend", "nextjs")
        self.assertEqual(p.returncode, 1, p.stdout + p.stderr)
        report = json.loads(p.stdout)
        self.assertFalse(report["passed"])
        self.assertIn("frontend repo's .factory/recipe.yml did not prove", report["error"])
        self.assertTrue(report["evidence"]["passed"])
        self.assertFalse(report["frontend"]["evidence"]["passed"])
        self.assertEqual(report["steps"][-1], "recipe proved from a clean clone")
        self.assertNotIn("next", report)

    def test_bad_slug_and_module(self):
        self.assertEqual(self.run_it(slug="Acme_App").returncode, 2)
        p = subprocess.run([sys.executable, SCRIPT, "--name", "A", "--slug", "a", "--pitch", "x", "--modules", "billing",
                            "--root", self.root], capture_output=True, text=True)
        self.assertEqual(p.returncode, 2)


if __name__ == "__main__":
    unittest.main()
