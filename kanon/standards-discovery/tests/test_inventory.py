import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import time
import unittest
from unittest import mock

import fixture_support as fs
from fixture_support import RECORDS, TempDirs, git, load_script, put, run_json, run_script
from fixture_support import read as read_text


def inv():
    return load_script("inventory.py")


class Inventory(TempDirs):
    def policy(self, repo, record="allowing.md"):
        code, out, err = run_script("check-policy.py", "--record", os.path.join(RECORDS, record), "--repo", repo, "--model", fs.MODEL)
        self.assertEqual(code, 0, out)
        path = os.path.join(self.tmp(), "policy.json")
        put(os.path.dirname(path), os.path.basename(path), out)
        return path

    def run_inventory(self, repo, policy):
        return run_json("inventory.py", "--policy", policy, "--repo", repo)

    def plain_repo(self, files):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        for rel, content in files.items():
            put(repo, rel, content)
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "init")
        return repo

    def fake_policy(self, warnings=(), result="continue"):
        path = os.path.join(self.tmp(), "policy.json")
        put(os.path.dirname(path), "policy.json", json.dumps({"result": result, "blocking": [], "warnings": list(warnings)}))
        return path


class InventoryOfTheFixture(Inventory):
    def test_inventory_of_the_fixture(self):
        repo, info = self.client()
        code, out = self.run_inventory(repo, self.policy(repo))
        self.assertEqual(code, 0)
        self.assertEqual(out["result"], "inventory")
        self.assertEqual(out["read_at"], git(repo, "rev-parse", "HEAD"))
        self.assertEqual(out["ignored"], ["app/Legacy/OldBilling.php"])
        self.assertEqual(
            out["sources"],
            {
                "instructions": ["AGENTS.md", "CLAUDE.md"],
                "docs": [],
                "linters": [".php-cs-fixer.dist.php"],
                "ci": [],
                "scripts": ["composer.json"],
                "pr_templates": [],
                "framework_config": [],
                "architecture_tests": [],
            },
        )
        self.assertEqual(out["code_files"], 4)
        self.assertEqual(
            out["siblings"],
            {
                "Controller": ["app/Http/Controllers/OrderController.php"],
                "Handler": ["app/Orders/CancelOrderHandler.php", "app/Orders/CreateOrderHandler.php"],
                "Test": ["tests/Orders/CreateOrderHandlerTest.php"],
            },
        )
        shas = git(repo, "log", "--format=%H").splitlines()
        self.assertEqual(
            out["commit_subjects"],
            [
                {"sha": shas[0], "subject": "feat(orders): order handlers"},
                {"sha": shas[1], "subject": "feat(orders): create and cancel handlers"},
                {"sha": shas[2], "subject": "chore: project setup"},
            ],
        )
        self.assertEqual(out["branches"], ["feature/ORD-12-cancel-refund", "main"])

    def test_a_subject_that_looks_like_a_sha_and_a_subject_with_spaces_and_tabs_stay_whole(self):
        repo, _ = self.client()
        put(repo, "app/Extra.php", "<?php\nclass Extra {}\n")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "fix:\tabc1234 spaced   subject")
        _, out = self.run_inventory(repo, self.policy(repo))
        self.assertEqual(out["commit_subjects"][0], {"sha": git(repo, "rev-parse", "HEAD"), "subject": "fix:\tabc1234 spaced   subject"})

    def test_every_listed_path_has_its_byte_size_and_no_other_path_has_one(self):
        repo, _ = self.client()
        put(repo, "docs/big.md", "x" * 5000 + "\n")
        put(repo, "app/Utf.php", "<?php\n// h\u00e9llo\nclass Utf {}\n")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "more files")
        _, out = self.run_inventory(repo, self.policy(repo))
        listed = [p for paths in out["sources"].values() for p in paths] + [p for v in out["siblings"].values() for p in v]
        self.assertEqual(sorted(out["sizes"]), sorted(set(listed)))
        for path, size in out["sizes"].items():
            self.assertEqual(size, os.path.getsize(os.path.join(repo, path)), path)
        self.assertEqual(out["sizes"]["docs/big.md"], 5001)

    def test_an_ignored_path_appears_in_no_other_list(self):
        repo, _ = self.client()
        _, out = self.run_inventory(repo, self.policy(repo))
        listed = [p for paths in out["sources"].values() for p in paths] + [p for v in out["siblings"].values() for p in v]
        self.assertNotIn("app/Legacy/OldBilling.php", listed)
        self.assertNotIn("Billing", out["siblings"])

    def test_siblings_are_the_three_most_recently_committed(self):
        repo, _ = self.client()
        for name in ("A", "B", "C"):
            put(repo, f"app/Orders/{name}Handler.php", f"<?php\nclass {name}Handler {{}}\n")
            git(repo, "add", "-A")
            git(repo, "commit", "-q", "-m", f"add {name}")
        _, out = self.run_inventory(repo, self.policy(repo))
        self.assertEqual(out["siblings"]["Handler"], ["app/Orders/CHandler.php", "app/Orders/BHandler.php", "app/Orders/AHandler.php"])

    def test_sources_cover_every_kind_the_issue_names(self):
        files = {
            "README.md": "# r\n", "CONTRIBUTING.md": "c\n", ".github/CONTRIBUTING.md": "c\n", "docs/adr/0001.md": "a\n",
            "docs/img.png": "x", "AGENTS.md": "a\n", "packages/x/CLAUDE.md": "c\n", ".cursor/rules/a.mdc": "r\n",
            ".cursorrules": "r\n", ".github/copilot-instructions.md": "c\n", "pint.json": "{}\n", "phpcs.xml.dist": "<x/>\n",
            "phpstan.neon": "\n", "deptrac.yaml": "\n", "phparkitect.php": "<?php\n", "rector.php": "<?php\n",
            "eslint.config.mjs": "\n", ".eslintrc.json": "{}\n", ".github/workflows/ci.yml": "on: push\n",
            ".gitlab-ci.yml": "\n", "bitbucket-pipelines.yml": "\n", "Jenkinsfile": "\n", "package.json": "{}\n",
            ".github/pull_request_template.md": "t\n", "vendor/pkg/CLAUDE.md": "dropped\n", "node_modules/x/package.json": "{}\n",
        }
        repo = self.plain_repo(files)
        _, out = self.run_inventory(repo, self.fake_policy())
        src = out["sources"]
        self.assertEqual(src["instructions"], [".cursor/rules/a.mdc", ".cursorrules", ".github/copilot-instructions.md", "AGENTS.md", "packages/x/CLAUDE.md"])
        self.assertEqual(src["docs"], [".github/CONTRIBUTING.md", "CONTRIBUTING.md", "README.md", "docs/adr/0001.md"])
        self.assertEqual(
            src["linters"],
            [".eslintrc.json", "deptrac.yaml", "eslint.config.mjs", "phparkitect.php", "phpcs.xml.dist", "phpstan.neon", "pint.json", "rector.php"],
        )
        self.assertEqual(src["ci"], [".github/workflows/ci.yml", ".gitlab-ci.yml", "Jenkinsfile", "bitbucket-pipelines.yml"])
        self.assertEqual(src["scripts"], ["package.json"])
        self.assertEqual(src["pr_templates"], [".github/pull_request_template.md"])
        self.assertEqual(src["framework_config"], [])
        self.assertEqual(src["architecture_tests"], [])


class SymfonyConfigFiles(Inventory):
    LISTED = [
        "config/bundles.php", "config/packages/dev/monolog.yaml", "config/packages/doctrine.php", "config/packages/framework.yaml",
        "config/packages/security.yml", "config/routes.yaml", "config/routes/attributes.yaml", "config/routes/dev/web_profiler.php",
        "config/services.yaml", "config/services_test.yaml",
    ]
    NOT_LISTED = ["config/preload.php", "config/other.yaml", "config/packages/NOTES.md", "src/Kernel.php", "templates/services.yaml", "app/config/packages/x.yaml"]

    def test_symfony_config_files_are_configured_sources(self):
        files = {path: "x: 1\n" for path in self.LISTED + self.NOT_LISTED}
        files["src/Kernel.php"] = "<?php\nclass Kernel {}\n"
        repo = self.plain_repo(files)
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["sources"]["framework_config"], self.LISTED)
        self.assertLessEqual(set(self.LISTED), set(out["sizes"]))

    def test_a_listed_config_file_is_not_counted_as_code(self):
        repo = self.plain_repo({"config/bundles.php": "<?php\nreturn [];\n", "src/Kernel.php": "<?php\nclass Kernel {}\n"})
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["code_files"], 1)

    def test_a_cited_config_line_resolves_and_an_ignored_one_does_not(self):
        repo = self.plain_repo({"config/packages/framework.yaml": "framework:\n  secret: x\n", ".aiignore": "config/services.yaml\n", "config/services.yaml": "services:\n"})
        sha = git(repo, "rev-parse", "HEAD")
        checker = load_script("check-overlay.py")
        found = inv().listing(repo, sha, {"config/services.yaml"})
        listed = inv().listed_paths(found)
        item = {"kind": "file", "path": "config/packages/framework.yaml", "start": 2, "end": None, "quote": "secret: x"}
        self.assertIsNone(checker.check_citation(repo, sha, item, {"config/services.yaml"}, listed))
        self.assertNotIn("config/services.yaml", listed)


class ArchitectureTests(Inventory):
    def listed(self, files, policy=None):
        repo = self.plain_repo(files)
        _, out = self.run_inventory(repo, self.fake_policy())
        return repo, out

    def test_architecture_test_folders_and_files_are_a_source_kind(self):
        _, out = self.listed({
            "tests/Architecture/LayersTest.php": "<?php\nclass LayersTest {}\n",
            "tests/Architecture/Deep/RulesTest.php": "<?php\nclass RulesTest {}\n",
            "tests/Arch/NamingTest.php": "<?php\nclass NamingTest {}\n",
            "tests/ArchTest.php": "<?php\narch('x');\n",
            "tests/Feature/ArchitectureTest.php": "<?php\nclass ArchitectureTest {}\n",
            "tests/Feature/OrderTest.php": "<?php\nclass OrderTest {}\n",
            "src/Architecture/Layers.php": "<?php\nclass Layers {}\n",
        })
        self.assertEqual(out["sources"]["architecture_tests"], [
            "tests/Arch/NamingTest.php", "tests/ArchTest.php", "tests/Architecture/Deep/RulesTest.php",
            "tests/Architecture/LayersTest.php", "tests/Feature/ArchitectureTest.php",
        ])

    def test_abstract_test_case_classes_are_listed_and_other_test_cases_are_not(self):
        _, out = self.listed({
            "tests/TestCase.php": "<?php\nabstract class TestCase extends BaseTestCase {}\n",
            "tests/Support/BaseTestCase.php": "<?php\nnamespace Tests;\n\nabstract class BaseTestCase {}\n",
            "tests/Support/ConcreteTestCase.php": "<?php\nclass ConcreteTestCase {}\n",
            "tests/Support/DocTestCase.php": "<?php\n/**\n * abstract class DocTestCase is described here\n */\nclass DocTestCase {}\n",
            "tests/Feature/FooTest.php": "<?php\nabstract class FooTest {}\n",
        })
        self.assertEqual(out["sources"]["architecture_tests"], ["tests/Support/BaseTestCase.php", "tests/TestCase.php"])

    def test_test_files_named_by_the_architecture_configs_are_listed(self):
        files = {
            "phparkitect.php": "<?php\nreturn static function (Config $config) {\n    $config->add(ClassSet::fromDir(__DIR__ . '/tests/Support/Layers.php'), $rule);\n};\n",
            "phpstan.neon": "parameters:\n    ignoreErrors:\n        - path: %rootDir%/../../../tests/Legacy/OldTest.php\n        - path: src/Elsewhere.php\n",
            "deptrac.yaml": "deptrac:\n  paths:\n    - ./tests/Support/DeptracFixture.php\n    - ./tests/Missing/Nope.php\n",
            "tests/Support/Layers.php": "<?php\nclass Layers {}\n",
            "tests/Legacy/OldTest.php": "<?php\nclass OldTest {}\n",
            "tests/Support/DeptracFixture.php": "<?php\nclass DeptracFixture {}\n",
            "tests/Support/Unnamed.php": "<?php\nclass Unnamed {}\n",
            "src/Elsewhere.php": "<?php\nclass Elsewhere {}\n",
        }
        _, out = self.listed(files)
        self.assertEqual(out["sources"]["architecture_tests"], ["tests/Legacy/OldTest.php", "tests/Support/DeptracFixture.php", "tests/Support/Layers.php"])

    def test_a_path_the_ai_policy_ignores_is_not_listed_even_when_a_config_names_it(self):
        _, out = self.listed({
            ".aiignore": "tests/Architecture/\ntests/Support/Hidden.php\n",
            "phparkitect.php": "<?php\n$x = 'tests/Support/Hidden.php';\n",
            "tests/Architecture/LayersTest.php": "<?php\nclass LayersTest {}\n",
            "tests/Support/Hidden.php": "<?php\nclass Hidden {}\n",
            "tests/TestCase.php": "<?php\nabstract class TestCase {}\n",
        })
        self.assertEqual(out["sources"]["architecture_tests"], ["tests/TestCase.php"])
        self.assertNotIn("tests/Support/Hidden.php", out["sizes"])

    def test_a_citation_into_an_architecture_test_resolves(self):
        repo, out = self.listed({"tests/Architecture/LayersTest.php": "<?php\nclass LayersTest {}\n", "app/A.php": "<?php\nclass A {}\n"})
        sha = git(repo, "rev-parse", "HEAD")
        listed = inv().listed_paths(inv().listing(repo, sha, set()))
        item = {"kind": "file", "path": "tests/Architecture/LayersTest.php", "start": 2, "end": None, "quote": "class LayersTest"}
        self.assertIsNone(load_script("check-overlay.py").check_citation(repo, sha, item, set(), listed))
        self.assertIn("tests/Architecture/LayersTest.php", out["sizes"])

    def test_an_architecture_test_is_not_counted_twice_in_sizes(self):
        _, out = self.listed({"tests/Architecture/LayersTest.php": "<?php\nclass LayersTest {}\n"})
        self.assertEqual(list(out["sizes"]), ["tests/Architecture/LayersTest.php"])


class RuleFilesAreInstructions(Inventory):
    def test_rule_files_are_instructions(self):
        repo = self.plain_repo({
            ".ai/rules/testing.md": "# Testing\n\nTests use PHPUnit.\nEvery test extends the base case.\n",
            ".ai/rules/project/x.md": "# X\n",
            ".ai/rules/notes.txt": "not a rule file\n",
            "app/A.php": "<?php\n",
        })
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["sources"]["instructions"], [".ai/rules/project/x.md", ".ai/rules/testing.md"])

    def test_a_citation_into_a_rule_file_resolves(self):
        repo = self.plain_repo({".ai/rules/testing.md": "# Testing\n\nTests use PHPUnit.\n", "app/A.php": "<?php\n"})
        sha = git(repo, "rev-parse", "HEAD")
        checker = load_script("check-overlay.py")
        listed = inv().listed_paths(inv().listing(repo, sha, set()))
        item = {"kind": "file", "path": ".ai/rules/testing.md", "start": 3, "end": None, "quote": "Tests use PHPUnit"}
        self.assertIsNone(checker.check_citation(repo, sha, item, set(), listed))


class SiblingKinds(Inventory):
    def test_blade_templates_are_not_siblings(self):
        repo = self.plain_repo({"resources/views/404.blade.php": "<div></div>\n", "app/Http/AController.php": "<?php\nclass AController {}\n"})
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["siblings"], {"Controller": ["app/Http/AController.php"]})

    def test_files_that_declare_no_class_form_no_kind(self):
        repo = self.plain_repo({
            "bootstrap/app.php": "<?php\nreturn Application::configure();\n",
            "public/index.php": "<?php\nrequire __DIR__ . '/../vendor/autoload.php';\n",
            "config/preload.php": "<?php\nreturn [];\n",
            "app/Notes.php": "<?php\n/**\n * class Notes does things\n */\nreturn ['class' => Foo::class];\n",
            "app/Http/AController.php": "<?php\nclass AController {}\n",
        })
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["siblings"], {"Controller": ["app/Http/AController.php"]})

    def test_every_class_like_declaration_counts(self):
        files = {
            "app/AClass.php": "<?php\nclass AClass {}\n",
            "app/BAbstractThing.php": "<?php\nnamespace App;\n\nabstract class BAbstractThing {}\n",
            "app/CFinalThing.php": "<?php\nfinal readonly class CFinalThing {}\n",
            "app/DThing.php": "<?php\nreadonly class DThing {}\n",
            "app/EInterface.php": "<?php\ninterface EInterface {}\n",
            "app/FTrait.php": "<?php\ntrait FTrait {}\n",
            "app/GEnum.php": "<?php\nenum GEnum: string { case A = 'a'; }\n",
            "app/HAttributed.php": "<?php\n#[Attr] final class HAttributed {}\n",
            "app/ICrlf.php": "<?php\r\nclass ICrlf\r\n{\r\n}\r\n",
        }
        repo = self.plain_repo(files)
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(sorted(out["siblings"]), ["Attributed", "Class", "Crlf", "Enum", "Interface", "Thing", "Trait"])
        self.assertEqual(sorted(out["siblings"]["Thing"]), ["app/BAbstractThing.php", "app/CFinalThing.php", "app/DThing.php"])

    def test_a_php_file_over_the_size_cap_is_skipped_and_one_at_the_cap_is_kept(self):
        cap = inv().MAX_SIBLING_BYTES
        head = "<?php\nclass X {}\n"
        files = {
            "app/AtCapHandler.php": head + "x" * (cap - len(head) - 1) + "\n",
            "app/OverCapHandler.php": head + "x" * (cap - len(head)) + "\n",
            "database/seeders/BigSeeder.php": "<?php\nclass BigSeeder {}\n" + "$rows[] = ['a' => 1];\n" * 3000,
        }
        self.assertEqual(len(files["app/AtCapHandler.php"]), cap)
        self.assertEqual(len(files["app/OverCapHandler.php"]), cap + 1)
        repo = self.plain_repo(files)
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["siblings"], {"Handler": ["app/AtCapHandler.php"]})
        self.assertNotIn("database/seeders/BigSeeder.php", out["sizes"])
        self.assertNotIn("app/OverCapHandler.php", out["sizes"])

    def test_the_kinds_are_ranked_by_class_files_only(self):
        files = {f"app/Config{n}Thing.php": "<?php\nreturn [];\n" for n in range(5)}
        files.update({f"app/R{n}Rule.php": "<?php\nclass R {}\n" for n in range(2)})
        repo = self.plain_repo(files)
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(sorted(out["siblings"]), ["Rule"])

    def test_a_missing_blob_of_a_php_file_stops_with_its_path(self):
        repo = self.plain_repo({"app/AHandler.php": "<?php\nclass AHandler {}\n"})
        oid = git(repo, "rev-parse", "HEAD:app/AHandler.php")
        os.remove(os.path.join(repo, ".git", "objects", oid[:2], oid[2:]))
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual((code, out["result"]), (1, "stop"), out)
        self.assertIn("app/AHandler.php", out["reason"])

    def thirty_kinds(self):
        files = {}
        for number in range(1, 31):
            copies = 4 if number <= 10 else 2
            for copy in range(copies):
                files[f"app/K{number:02d}/{copy}K{number:02d}.php"] = f"<?php\nclass Copy{copy}K{number:02d} {{}}\n"
        return self.plain_repo(files)

    def test_sibling_kinds_are_capped(self):
        repo = self.thirty_kinds()
        _, out = self.run_inventory(repo, self.fake_policy())
        # K01 to K10 hold 4 files each. K11 to K30 hold 2, so ties by name keep K11 to K25.
        self.assertEqual(sorted(out["siblings"]), [f"K{n:02d}" for n in range(1, 26)])
        self.assertEqual(max(len(paths) for paths in out["siblings"].values()), 3)
        self.assertEqual(len(out["siblings"]["K01"]), 3)
        self.assertEqual(len(out["siblings"]["K11"]), 2)

    def test_a_citation_of_a_file_in_a_dropped_kind_fails(self):
        repo = self.thirty_kinds()
        sha = git(repo, "rev-parse", "HEAD")
        listed = inv().listed_paths(inv().listing(repo, sha, set()))
        checker = load_script("check-overlay.py")
        item = {"kind": "file", "path": "app/K26/0K26.php", "start": 1, "end": None, "quote": None}
        self.assertIn("not a path the inventory lists", checker.check_citation(repo, sha, item, set(), listed))
        kept = {"kind": "file", "path": "app/K25/0K25.php", "start": 1, "end": None, "quote": None}
        self.assertIsNone(checker.check_citation(repo, sha, kept, set(), listed))


class ConfigScanIsLinear(Inventory):
    def test_a_long_line_in_an_architecture_config_is_scanned_in_well_under_a_second(self):
        import time
        repo = self.plain_repo({
            "phpstan.neon": "parameters:\n    x: " + "a" * 80000 + "\n",
            "deptrac.yaml": "deptrac:\n  x: " + "a/" * 40000 + "\n",
            "tests/Support/Layers.php": "<?php\nclass Layers {}\n",
        })
        started = time.monotonic()
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(code, 0, out)
        self.assertLess(time.monotonic() - started, 2.0)

    def test_only_the_first_32_kib_of_a_config_is_scanned(self):
        late = "x" * (32 * 1024) + "\n- tests/Support/Layers.php\n"
        repo = self.plain_repo({
            "phpstan.neon": late,
            "deptrac.yaml": "paths:\n  - ./tests/Support/Other.php\n",
            "tests/Support/Layers.php": "<?php\nclass Layers {}\n",
            "tests/Support/Other.php": "<?php\nclass Other {}\n",
        })
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["sources"]["architecture_tests"], ["tests/Support/Other.php"])


class CommitSubjectsAreNulSplit(Inventory):
    def test_a_subject_with_vertical_tab_and_next_line_stays_one_subject(self):
        repo = self.plain_repo({"app/AHandler.php": "<?php\nclass AHandler {}\n"})
        put(repo, "app/B.php", "x")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "one\x0btwo\u0085three")
        subjects = inv().commit_subjects(repo, git(repo, "rev-parse", "HEAD"))
        self.assertEqual([s["subject"] for s in subjects], ["one\x0btwo\u0085three", "init"])
        for entry in subjects:
            self.assertRegex(entry["sha"], r"^[0-9a-f]{40}$")

    def test_a_sha_that_is_not_40_hex_stops(self):
        module = inv()
        repo = self.plain_repo({"app/AHandler.php": "<?php\nclass AHandler {}\n"})
        real = module.log
        fake = subprocess.CompletedProcess([], 0, stdout=b"not-a-sha\0subject\0", stderr=b"")
        with mock.patch.object(module, "log", return_value=fake):
            with self.assertRaises(module.Stop):
                module.commit_subjects(repo, "HEAD")
        self.assertIs(module.log, real)


class ArchitectureTestPathsAreAnchored(Inventory):
    def test_a_name_that_only_ends_in_arch_is_not_an_architecture_test(self):
        repo = self.plain_repo({
            "app/SearchTest.php": "<?php\nclass SearchTest {}\n",
            "tests/Unit/ResearchTest.php": "<?php\nclass ResearchTest {}\n",
            "tests/Unit/OrderArchTest.php": "<?php\nclass OrderArchTest {}\n",
            "tests/Unit/OrderArchitectureTest.php": "<?php\nclass OrderArchitectureTest {}\n",
            "tests/Architecture/LayersTest.php": "<?php\nclass LayersTest {}\n",
        })
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["sources"]["architecture_tests"], [
            "tests/Architecture/LayersTest.php", "tests/Unit/OrderArchTest.php", "tests/Unit/OrderArchitectureTest.php",
        ])


class ClassDeclarations(Inventory):
    def declares(self, text):
        return bool(inv().declares_class(text))

    def test_one_line_files_declare_a_class(self):
        self.assertTrue(self.declares("<?php class Foo {}"))
        self.assertTrue(self.declares("<?php namespace A; final class B {}"))

    def test_a_class_after_an_attribute_holding_a_bracket_is_found(self):
        self.assertTrue(self.declares("<?php\n#[Route(['a' => 'b'])] final class Foo {}\n"))
        self.assertTrue(self.declares("<?php\n#[Attr('a]b')]\nclass Foo {}\n"))

    def test_a_class_line_in_a_comment_or_string_or_a_class_constant_is_not_a_declaration(self):
        self.assertFalse(self.declares("<?php\n/*\nclass Foo {}\n*/\nreturn [];\n"))
        self.assertFalse(self.declares("<?php\n/** unterminated\nclass Foo {}\n"))
        self.assertFalse(self.declares("<?php\n// class Foo {}\n# class Foo {}\nreturn Foo::class;\n"))
        self.assertFalse(self.declares("<?php\n$x = 'class Foo {}';\n$y = \"enum Foo\";\n"))
        self.assertFalse(self.declares("<?php\nreturn new class extends Foo {};\n"))

    def test_an_unterminated_string_full_of_escapes_is_scanned_in_linear_time(self):
        for quote in ("'", '"'):
            with self.subTest(quote=quote):
                body = "<?php\n" + quote + ("\\" + quote) * ((32 * 1024 - 8) // 2)
                for text in (body, body + "\\"):
                    started = time.monotonic()
                    self.assertFalse(self.declares(text))
                    self.assertLess(time.monotonic() - started, 1.0)

    def test_an_unterminated_string_runs_to_the_end_of_the_text(self):
        self.assertFalse(self.declares("<?php\n$x = 'class Foo {}\n"))
        self.assertFalse(self.declares('<?php\n$x = "class Foo {}\n'))
        self.assertTrue(self.declares("<?php\n$x = 'a';\nclass Foo {}\n"))

    def test_the_other_declaration_kinds_are_found(self):
        for text in ("<?php enum A: string { case X = 'x'; }", "<?php interface A {}", "<?php trait A {}", "<?php abstract readonly class A {}"):
            self.assertTrue(self.declares(text), text)

    def test_a_one_line_class_forms_a_sibling_kind(self):
        repo = self.plain_repo({"app/AController.php": "<?php class AController {}"})
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["siblings"], {"Controller": ["app/AController.php"]})


class ReadBlobsFailures(Inventory):
    def test_an_empty_or_failed_cat_file_output_stops(self):
        module = inv()
        repo = self.plain_repo({"app/AHandler.php": "<?php\nclass AHandler {}\n"})
        oid = git(repo, "rev-parse", "HEAD:app/AHandler.php")
        for result in (
            subprocess.CompletedProcess([], 0, stdout=b"", stderr=b""),
            subprocess.CompletedProcess([], 128, stdout=b"", stderr=b"fatal"),
            subprocess.CompletedProcess([], 0, stdout=b"garbage with no newline", stderr=b""),
            subprocess.CompletedProcess([], 0, stdout=oid.encode() + b" blob xyz\nabc\n", stderr=b""),
            subprocess.CompletedProcess([], 0, stdout=oid.encode() + b" blob 500\nabc\n", stderr=b""),
        ):
            with mock.patch.object(module, "git", return_value=result):
                with self.assertRaises(module.Stop):
                    module.read_blobs(repo, {"app/AHandler.php": oid})


class InventoryNeedsAContinue(Inventory):
    def test_a_stop_policy_exits_1_and_runs_no_git_command(self):
        stop = self.fake_policy(result="stop")
        out = io.StringIO()
        with mock.patch.object(subprocess, "run", side_effect=AssertionError("git ran")), contextlib.redirect_stdout(out):
            code = inv().main(["--policy", stop, "--repo", self.tmp()])
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out.getvalue())["result"], "stop")

    def test_an_unreadable_policy_exits_1(self):
        code, out = run_json("inventory.py", "--policy", os.path.join(self.tmp(), "none.json"), "--repo", self.tmp())
        self.assertEqual((code, out["result"]), (1, "stop"))


class IgnorePatterns(Inventory):
    def setUp(self):
        self.repo = self.plain_repo(
            {
                "secrets/k.php": "<?php\n", "secrets/keep.php": "<?php\n", "a/secrets/k.php": "<?php\n",
                "b/secret_x.php": "<?php\n", "root.php": "<?php\n", "a/root.php": "<?php\n", "ok.php": "<?php\n",
            }
        )
        self.head = git(self.repo, "rev-parse", "HEAD")

    def match(self, lines):
        return inv().ignored_by(self.repo, "".join(line + "\n" for line in lines).encode(), self.head)

    def test_a_bare_name_matches_at_any_depth(self):
        self.assertEqual(self.match(["secrets"]), {"secrets/k.php", "secrets/keep.php", "a/secrets/k.php"})

    def test_a_double_star_pattern_matches(self):
        self.assertIn("secrets/k.php", self.match(["**/secret*"]))
        self.assertIn("b/secret_x.php", self.match(["**/secret*"]))

    def test_a_rooted_pattern_matches_only_the_root(self):
        self.assertEqual(self.match(["/root.php"]), {"root.php"})

    def test_a_negated_child_of_an_ignored_folder_stays_ignored(self):
        got = self.match(["secrets/", "!secrets/keep.php"])
        self.assertIn("secrets/keep.php", got)
        self.assertIn("secrets/k.php", got)

    def test_the_file_is_read_by_git_as_an_ignore_file(self):
        repo = self.plain_repo({
            "app/Legacy/Old.php": "<?php\n", "trail ": "x\n", "#hash.php": "<?php\n", "spaced.php": "<?php\n",
            "commented.php": "<?php\n", "kept.php": "<?php\n",
        })
        head = git(repo, "rev-parse", "HEAD")
        blob = "\ufeffapp/Legacy/\n# commented.php\ntrail\\ \n\\#hash.php\nspaced.php   \n".encode()
        self.assertEqual(inv().ignored_by(repo, blob, head), {"app/Legacy/Old.php", "trail ", "#hash.php", "spaced.php"})

    def test_a_bom_in_a_committed_aiignore_keeps_its_first_pattern(self):
        repo, _ = self.client()
        put(repo, ".aiignore", b"\xef\xbb\xbfapp/Legacy/\n")
        git(repo, "commit", "-qam", "chore: aiignore with a BOM")
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual((code, out["ignored"]), (0, ["app/Legacy/OldBilling.php"]))

    def test_no_patterns_ignore_nothing(self):
        self.assertEqual(self.match([]), set())


class IgnoreFilesAtReadAt(Inventory):
    """The ignore files are read from the read_at commit through git, never from policy.json."""

    def listed(self, out):
        return [p for paths in out["sources"].values() for p in paths] + [p for v in out["siblings"].values() for p in v]

    def test_a_negation_in_one_file_cannot_unignore_what_the_other_hides(self):
        repo = self.plain_repo({
            ".aiignore": "config/secrets.php\n", ".cursorignore": "*.log\n!*.php\n",
            "config/secrets.php": "<?php return ['key' => 'live'];\n", "app/AHandler.php": "<?php\n", "CLAUDE.md": "x\n",
        })
        code, out = self.run_inventory(repo, self.policy(repo))
        self.assertEqual(code, 0, out)
        self.assertIn("config/secrets.php", out["ignored"])
        self.assertNotIn("config/secrets.php", self.listed(out))

    def test_a_policy_json_without_ignore_warnings_still_ignores(self):
        repo, _ = self.client()
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(code, 0, out)
        self.assertEqual(out["ignored"], ["app/Legacy/OldBilling.php"])
        self.assertNotIn("Billing", out["siblings"])

    def test_an_uncommitted_ignore_line_stops(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        put(repo, ".aiignore", read_text(repo, ".aiignore") + "app/Orders/\n")
        code, out = self.run_inventory(repo, policy)
        self.assertEqual((code, out["result"]), (1, "stop"))
        self.assertIn(".aiignore", out["reason"])
        self.assertNotIn("sources", out)

    def test_an_untracked_cursorignore_stops(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        put(repo, ".cursorignore", "app/Orders/\n")
        code, out = self.run_inventory(repo, policy)
        self.assertEqual(code, 1)
        self.assertIn(".cursorignore", out["reason"])

    def test_a_deleted_ignore_file_in_the_working_tree_stops(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        os.remove(os.path.join(repo, ".aiignore"))
        self.assertEqual(self.run_inventory(repo, policy)[0], 1)

    def commit_ignore_entry(self, repo, kind):
        os.remove(os.path.join(repo, ".aiignore"))
        if kind == "symlink":
            os.symlink("/etc/hosts", os.path.join(repo, ".aiignore"))
        elif kind == "folder":
            put(repo, ".aiignore/patterns", "app/Legacy/\n")
        git(repo, "add", "-A")
        if kind == "gitlink":
            git(repo, "update-index", "--add", "--cacheinfo", f"160000,{git(repo, 'rev-parse', 'HEAD')},.aiignore")
        git(repo, "commit", "-q", "-m", f"ignore file as a {kind}")

    def test_an_ignore_file_that_is_a_symlink_folder_or_gitlink_at_read_at_stops(self):
        for kind in ("symlink", "folder", "gitlink"):
            with self.subTest(kind=kind):
                repo, _ = self.client()
                self.commit_ignore_entry(repo, kind)
                code, out = self.run_inventory(repo, self.fake_policy())
                self.assertEqual((code, out["result"]), (1, "stop"), out)
                self.assertIn(".aiignore", out["reason"])
                self.assertNotIn("sources", out)

    def test_a_symlink_warning_on_another_file_does_not_stop(self):
        repo, _ = self.client()
        policy = self.fake_policy([{"file": "docs", "signal": "symlink"}])
        self.assertEqual(self.run_inventory(repo, policy)[0], 0)


class GitConfigOfTheClient(Inventory):
    def signed_head(self, repo, program):
        head = git(repo, "cat-file", "commit", "HEAD")
        header, body = head.split("\n\n", 1)
        signed = header + "\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n" + body + "\n"
        made = subprocess.run(["git", "-C", repo, "hash-object", "-t", "commit", "-w", "--stdin"], input=signed.encode(), capture_output=True, check=True)
        git(repo, "update-ref", "refs/heads/main", made.stdout.decode().strip())
        git(repo, "config", "log.showSignature", "true")
        git(repo, "config", "gpg.program", program)

    def test_a_repo_relative_gpg_program_does_not_run(self):
        repo, _ = self.client()
        marker = os.path.join(self.tmp(), "ran")
        put(repo, "tools/gpg.sh", f"#!/bin/sh\ntouch '{marker}'\nexit 1\n")
        os.chmod(os.path.join(repo, "tools/gpg.sh"), 0o755)
        self.signed_head(repo, "./tools/gpg.sh")
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(code, 0, out)
        self.assertFalse(os.path.exists(marker))

    def test_a_lazy_fetch_through_an_ssh_command_does_not_run(self):
        repo, _ = self.client()
        marker = os.path.join(self.tmp(), "ran")
        for key, value in (("core.repositoryformatversion", "1"), ("extensions.partialClone", "origin"),
                           ("remote.origin.url", "ssh://example.invalid/x"), ("remote.origin.promisor", "true"),
                           ("core.sshCommand", f"touch '{marker}'; false")):
            git(repo, "config", key, value)
        oid = git(repo, "rev-parse", "HEAD:.aiignore")
        os.remove(os.path.join(repo, ".git", "objects", oid[:2], oid[2:]))
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual((code, out["result"]), (1, "stop"), out)
        self.assertIn(".aiignore", out["reason"])
        self.assertFalse(os.path.exists(marker))

    def test_a_missing_blob_of_a_listed_file_stops_with_its_path(self):
        repo, _ = self.client()
        oid = git(repo, "rev-parse", "HEAD:CLAUDE.md")
        os.remove(os.path.join(repo, ".git", "objects", oid[:2], oid[2:]))
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual((code, out["result"]), (1, "stop"), out)
        self.assertIn("CLAUDE.md", out["reason"])
        self.assertIn("object store", out["reason"])

    def test_git_location_variables_in_the_callers_environment_are_dropped(self):
        repo, _ = self.client()
        expected = self.run_inventory(repo, self.fake_policy())
        other = self.plain_repo({"x.php": "<?php\n"})
        done = subprocess.run(
            [sys.executable, os.path.join(fs.SCRIPTS, "inventory.py"), "--policy", self.fake_policy(), "--repo", repo],
            env={**fs.GIT_ENV, "GIT_DIR": os.path.join(other, ".git"), "GIT_WORK_TREE": other, "GIT_INDEX_FILE": os.path.join(other, "nope")},
            capture_output=True, text=True,
        )
        self.assertEqual((done.returncode, json.loads(done.stdout)), expected)

    def test_a_split_index_repo_is_left_unchanged(self):
        repo, info = self.client()
        git(repo, "config", "core.splitIndex", "true")
        git(repo, "update-index", "--split-index")
        work = fs.make_work(info, os.path.join(self.tmp(), "work"), os.path.join(RECORDS, "allowing.md"), repo)
        before = fs.snapshot(repo)
        code, _ = self.run_inventory(repo, os.path.join(work, "policy.json"))
        self.assertEqual(code, 0)
        code, out = run_json("check-overlay.py", "--work", work, "--repo", repo, "--kanon-root", fs.REPO_ROOT)
        self.assertEqual((code, out["result"]), (0, "ok"), out)
        self.assertEqual(fs.snapshot(repo), before)

    def test_no_script_reads_the_real_index(self):
        # git refreshes the mtime of a split index's shared index on every read of the index, so the
        # scripts read the read_at tree and the working tree only. A broken index proves it.
        repo, info = self.client()
        work = fs.make_work(info, os.path.join(self.tmp(), "work"), os.path.join(RECORDS, "allowing.md"), repo)
        code, expected = self.run_inventory(repo, os.path.join(work, "policy.json"))
        put(repo, ".git/index", b"not an index")
        self.assertNotEqual(subprocess.run(["git", "-C", repo, "ls-files"], capture_output=True).returncode, 0)
        self.assertEqual(self.run_inventory(repo, os.path.join(work, "policy.json")), (code, expected))
        code, out = run_json("check-overlay.py", "--work", work, "--repo", repo, "--kanon-root", fs.REPO_ROOT)
        self.assertEqual((code, out["result"]), (0, "ok"), out)

    def test_a_folder_inside_the_repo_stops(self):
        repo, _ = self.client()
        code, out = self.run_inventory(os.path.join(repo, "app"), self.fake_policy())
        self.assertEqual((code, out["result"]), (1, "stop"))
        self.assertIn("top level", out["reason"])


class SymlinksAndDirtyPaths(Inventory):
    def test_a_tracked_symlink_and_a_submodule_appear_in_no_list(self):
        repo, info = self.client()
        os.symlink("/etc/hosts", os.path.join(repo, "docs-link.md"))
        os.makedirs(os.path.join(repo, "docs"))
        os.symlink("/etc/hosts", os.path.join(repo, "docs", "hosts.md"))
        os.symlink("/etc/hosts", os.path.join(repo, "app", "LinkHandler.php"))
        git(repo, "add", "-A")
        git(repo, "update-index", "--add", "--cacheinfo", f"160000,{info['read_at']},app/SubHandler.php")
        git(repo, "commit", "-q", "-m", "links")
        _, out = self.run_inventory(repo, self.policy(repo))
        shown = json.dumps(out)
        for name in ("docs-link.md", "docs/hosts.md", "LinkHandler", "SubHandler"):
            self.assertNotIn(name, shown)

    def test_an_edited_instruction_file_stops_with_its_path(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        put(repo, "CLAUDE.md", "edited\n")
        code, out = self.run_inventory(repo, policy)
        self.assertEqual((code, out["result"]), (1, "stop"))
        self.assertIn("CLAUDE.md", json.dumps(out))

    def test_a_staged_edit_to_a_listed_sibling_stops(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        put(repo, "app/Orders/CreateOrderHandler.php", "<?php\n// edited\n")
        git(repo, "add", "-A")
        code, out = self.run_inventory(repo, policy)
        self.assertEqual(code, 1)
        self.assertIn("app/Orders/CreateOrderHandler.php", json.dumps(out))

    def test_an_untracked_file_does_not_stop_and_is_not_listed(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        put(repo, "NOTES.md", "mine\n")
        put(repo, "vendor/x/y.php", "<?php\n")
        code, out = self.run_inventory(repo, policy)
        self.assertEqual(code, 0)
        self.assertNotIn("NOTES.md", json.dumps(out))

    def test_a_listed_file_replaced_by_a_symlink_stops(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        target = os.path.join(self.tmp(), "CLAUDE.md")
        put(os.path.dirname(target), "CLAUDE.md", read_text(repo, "CLAUDE.md"))
        os.remove(os.path.join(repo, "CLAUDE.md"))
        os.symlink(target, os.path.join(repo, "CLAUDE.md"))
        code, out = self.run_inventory(repo, policy)
        self.assertEqual(code, 1)
        self.assertIn("CLAUDE.md", out["reason"])

    def test_a_listed_file_under_a_symlinked_folder_stops(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        elsewhere = os.path.join(self.tmp(), "Orders")
        shutil.copytree(os.path.join(repo, "app", "Orders"), elsewhere)
        shutil.rmtree(os.path.join(repo, "app", "Orders"))
        os.symlink(elsewhere, os.path.join(repo, "app", "Orders"))
        code, out = self.run_inventory(repo, policy)
        self.assertEqual(code, 1)
        self.assertIn("app/Orders/", out["reason"])

    def test_a_dirty_file_the_inventory_ignores_does_not_stop(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        put(repo, "app/Legacy/OldBilling.php", "<?php\n// edited\n")
        self.assertEqual(self.run_inventory(repo, policy)[0], 0)


class NoCode(Inventory):
    def test_an_unborn_repo_is_no_code(self):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual((code, out["result"], out["read_at"]), (0, "no-code", None))

    def test_readme_and_composer_json_are_no_code(self):
        repo = self.plain_repo({"README.md": "# r\n", "composer.json": "{}\n", "LICENSE": "x\n"})
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual((code, out["result"], out["code_files"]), (0, "no-code", 0))

    def test_a_config_file_is_not_code(self):
        repo = self.plain_repo({"README.md": "# r\n", "vite.config.js": "x\n", "tailwind.config.ts": "x\n"})
        self.assertEqual(self.run_inventory(repo, self.fake_policy())[1]["result"], "no-code")

    def test_readme_and_claude_md_give_an_inventory(self):
        repo = self.plain_repo({"README.md": "# r\n", "CLAUDE.md": "rules\n"})
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual((code, out["result"]), (0, "inventory"))

    def test_a_source_file_alone_gives_an_inventory(self):
        repo = self.plain_repo({"app/Foo.php": "<?php\n"})
        self.assertEqual(self.run_inventory(repo, self.fake_policy())[1]["result"], "inventory")

    def test_an_unborn_repo_with_staged_files_stops(self):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        put(repo, "CLAUDE.md", "x\n")
        git(repo, "add", "-A")
        self.assertEqual(self.run_inventory(repo, self.fake_policy())[0], 1)

    def test_a_folder_that_is_not_a_repo_stops(self):
        self.assertEqual(self.run_inventory(self.tmp(), self.fake_policy())[0], 1)


class InventoryWritesNothing(Inventory):
    def test_a_snapshot_of_the_repo_is_the_same_after(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        before = fs.snapshot(repo)
        code, out = self.run_inventory(repo, policy)
        self.assertEqual(code, 0)
        self.assertEqual(fs.snapshot(repo), before)

    def test_a_stop_for_a_dirty_path_writes_nothing_either(self):
        repo, _ = self.client()
        policy = self.policy(repo)
        put(repo, "CLAUDE.md", "edited\n")
        before = fs.snapshot(repo)
        self.assertEqual(self.run_inventory(repo, policy)[0], 1)
        self.assertEqual(fs.snapshot(repo), before)


class NextjsSiblings(Inventory):
    NEXT = json.dumps({"dependencies": {"next": "15.0.0"}})
    TS = "export const a = 1;\n"

    def siblings(self, files):
        repo = self.plain_repo(files)
        code, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual((code, out["result"]), (0, "inventory"), out)
        return out["siblings"]

    def next_repo(self, files, package=None):
        return {"package.json": package or self.NEXT, **files}

    def test_the_fixture_lists_its_ts_and_tsx_files_by_kind(self):
        repo, _ = self.nextjs_client()
        _, out = self.run_inventory(repo, self.policy(repo))
        self.assertEqual(out["siblings"], {
            "components": ["src/features/orders/components/order-list.tsx"],
            "layout": ["src/app/layout.tsx"],
            "lib": ["src/lib/apiClient.ts"],
        })
        for paths in out["siblings"].values():
            for path in paths:
                self.assertIn(path, out["sizes"])

    def test_a_special_route_file_under_app_takes_its_stem_as_kind(self):
        stems = ["page", "layout", "template", "loading", "error", "global-error", "not-found", "route", "default"]
        files = {f"src/app/orders/{stem}.tsx": self.TS for stem in stems}
        files["src/app/orders/order-card.tsx"] = self.TS
        files["app/page.tsx"] = self.TS
        siblings = self.siblings(self.next_repo(files))
        self.assertEqual(sorted(siblings), sorted(stems + ["orders"]))
        self.assertEqual(sorted(siblings["page"]), ["app/page.tsx", "src/app/orders/page.tsx"])
        self.assertEqual(siblings["orders"], ["src/app/orders/order-card.tsx"])

    def test_a_special_name_outside_an_app_folder_takes_its_folder(self):
        siblings = self.siblings(self.next_repo({"src/features/orders/page.tsx": self.TS, "src/application/layout.tsx": self.TS}))
        self.assertEqual(siblings, {"application": ["src/application/layout.tsx"], "orders": ["src/features/orders/page.tsx"]})

    def test_a_file_at_the_repo_root_takes_its_stem_as_kind(self):
        self.assertEqual(self.siblings(self.next_repo({"middleware.ts": self.TS})), {"middleware": ["middleware.ts"]})

    def test_declaration_files_are_not_siblings(self):
        siblings = self.siblings(self.next_repo({"src/types/env.d.ts": self.TS, "src/types/order.ts": self.TS}))
        self.assertEqual(siblings, {"types": ["src/types/order.ts"]})

    def test_tests_and_stories_stay_in_and_other_extensions_stay_out(self):
        files = {"src/lib/a.test.ts": self.TS, "src/ui/b.stories.tsx": self.TS, "src/lib/c.js": self.TS, "src/lib/d.mjs": self.TS}
        self.assertEqual(self.siblings(self.next_repo(files)), {"lib": ["src/lib/a.test.ts"], "ui": ["src/ui/b.stories.tsx"]})

    def test_a_ts_file_over_the_size_cap_is_not_a_sibling(self):
        cap = 32 * 1024
        files = {"src/lib/at-cap.ts": "x" * cap, "src/lib/over-cap.ts": "x" * (cap + 1)}
        repo = self.plain_repo(self.next_repo(files))
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["siblings"], {"lib": ["src/lib/at-cap.ts"]})
        self.assertNotIn("src/lib/over-cap.ts", out["sizes"])

    def test_a_ts_file_the_ai_policy_ignores_is_not_a_sibling(self):
        files = self.next_repo({".aiignore": "src/legacy/\n", "src/legacy/old.ts": self.TS, "src/lib/new.ts": self.TS})
        self.assertEqual(self.siblings(files), {"lib": ["src/lib/new.ts"]})

    def test_config_files_and_vendor_folders_are_not_siblings(self):
        files = {"vitest.config.ts": self.TS, "next.config.ts": self.TS, "node_modules/x/index.ts": self.TS, "vendor/y/z.ts": self.TS, "src/lib/a.ts": self.TS}
        self.assertEqual(self.siblings(self.next_repo(files)), {"lib": ["src/lib/a.ts"]})

    def test_three_per_kind_with_the_most_recently_committed_first(self):
        repo = self.plain_repo(self.next_repo({}))
        for name in ("a", "b", "c", "d"):
            put(repo, f"src/lib/{name}.ts", self.TS)
            git(repo, "add", "-A")
            git(repo, "commit", "-q", "-m", f"add {name}")
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["siblings"], {"lib": ["src/lib/d.ts", "src/lib/c.ts", "src/lib/b.ts"]})

    def test_at_most_25_kinds_the_largest_first_with_ties_by_name(self):
        files = {f"src/k{n:02d}/a.ts": self.TS for n in range(1, 28)}
        files.update({"src/k27/b.ts": self.TS, "src/k26/b.ts": self.TS})
        siblings = self.siblings(self.next_repo(files))
        self.assertEqual(sorted(siblings), [f"k{n:02d}" for n in range(1, 24)] + ["k26", "k27"])
        self.assertEqual(list(siblings), sorted(siblings))

    def test_a_package_with_next_in_dev_or_optional_dependencies_counts(self):
        for section in ("devDependencies", "optionalDependencies"):
            with self.subTest(section=section):
                package = json.dumps({section: {"next": "15.0.0"}})
                self.assertEqual(self.siblings({"package.json": package, "src/lib/a.ts": self.TS}), {"lib": ["src/lib/a.ts"]})

    def test_a_root_composer_json_keeps_the_php_siblings_even_when_package_json_lists_next(self):
        files = {
            "composer.json": "{}\n", "package.json": self.NEXT, "resources/js/app.ts": self.TS,
            "app/Http/OrderController.php": "<?php\nclass OrderController {}\n",
        }
        self.assertEqual(self.siblings(files), {"Controller": ["app/Http/OrderController.php"]})

    def test_a_package_without_next_gets_no_ts_siblings(self):
        package = json.dumps({"dependencies": {"react": "19.0.0"}})
        self.assertEqual(self.siblings({"package.json": package, "src/lib/a.ts": self.TS}), {})

    def test_next_as_a_peer_dependency_only_is_not_a_next_project(self):
        package = json.dumps({"peerDependencies": {"next": ">=14"}})
        self.assertEqual(self.siblings({"package.json": package, "src/lib/a.ts": self.TS}), {})

    def test_no_package_json_gets_no_ts_siblings(self):
        self.assertEqual(self.siblings({"src/lib/a.ts": self.TS}), {})

    def test_a_package_json_that_is_not_readable_never_stops_the_run(self):
        bad = {
            "bad json": "{not json",
            "not an object": "[1, 2]",
            "null": "null",
            "deps not a dict": json.dumps({"dependencies": ["next"]}),
            "empty": "",
        }
        for label, package in bad.items():
            with self.subTest(label=label):
                self.assertEqual(self.siblings({"package.json": package, "src/lib/a.ts": self.TS}), {})

    def test_a_broken_package_json_leaves_the_php_siblings_as_they_were(self):
        files = {"package.json": "{not json", "app/Http/OrderController.php": "<?php\nclass OrderController {}\n", "src/lib/a.ts": self.TS}
        self.assertEqual(self.siblings(files), {"Controller": ["app/Http/OrderController.php"]})

    def test_the_package_json_is_read_at_the_commit_not_from_the_working_tree(self):
        repo = self.plain_repo({"package.json": self.NEXT, "src/lib/a.ts": self.TS})
        put(repo, "package.json", "{}\n")
        found = inv().listing(repo, git(repo, "rev-parse", "HEAD"), set())
        self.assertEqual(found["siblings"], {"lib": ["src/lib/a.ts"]})


class InventoryOfANextjsProject(Inventory):
    def test_the_fixture_lists_both_lint_configs_and_the_next_sources(self):
        repo, _ = self.nextjs_client()
        code, out = self.run_inventory(repo, self.policy(repo))
        self.assertEqual((code, out["result"]), (0, "inventory"))
        src = out["sources"]
        self.assertEqual(src["linters"], [".oxlintrc.json", "eslint.config.mjs"])
        self.assertEqual(src["instructions"], ["AGENTS.md"])
        self.assertEqual(src["framework_config"], ["next.config.ts", "tsconfig.json"])
        self.assertEqual(src["scripts"], ["package.json"])
        for path in (".oxlintrc.json", "eslint.config.mjs", "next.config.ts", "tsconfig.json", "AGENTS.md"):
            self.assertIn(path, out["sizes"])

    def test_every_oxlint_and_eslint_config_name_is_a_linter(self):
        names = [
            ".oxlintrc.json", "oxlint.config.ts", "oxlint.config.js", "oxlint.config.mjs", "oxlint.config.cts", "apps/web/.oxlintrc.json",
            "eslint.config.js", "eslint.config.mts", ".eslintrc", ".eslintrc.js", ".eslintrc.cjs", ".eslintrc.json", ".eslintrc.yaml", ".eslintrc.yml",
        ]
        repo = self.plain_repo({name: "\n" for name in names})
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["sources"]["linters"], sorted(names))

    def test_a_repo_with_only_one_of_the_two_lint_tools_lists_that_one(self):
        for name in (".oxlintrc.json", "eslint.config.mjs"):
            with self.subTest(name=name):
                repo = self.plain_repo({name: "{}\n", "src/a.ts": "export {};\n"})
                _, out = self.run_inventory(repo, self.fake_policy())
                self.assertEqual(out["sources"]["linters"], [name])

    def test_tsconfig_and_next_config_variants_are_framework_config(self):
        names = ["tsconfig.json", "tsconfig.build.json", "apps/web/tsconfig.json", "next.config.js", "next.config.mjs", "next.config.ts", "apps/web/next.config.mjs"]
        repo = self.plain_repo({name: "{}\n" for name in names})
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["sources"]["framework_config"], sorted(names))

    def test_ai_rules_are_instructions_and_a_lookalike_config_is_not_a_source(self):
        repo = self.plain_repo({".ai/rules/a.md": "r\n", "tsconfig.json.bak": "{}\n", "next.config.txt": "x\n", "src/a.ts": "export {};\n"})
        _, out = self.run_inventory(repo, self.fake_policy())
        self.assertEqual(out["sources"]["instructions"], [".ai/rules/a.md"])
        self.assertEqual(out["sources"]["framework_config"], [])
        self.assertEqual(out["sources"]["linters"], [])


if __name__ == "__main__":
    unittest.main()
