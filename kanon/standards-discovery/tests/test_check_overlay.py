import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

import fixture_support as fs
from fixture_support import REPO_ROOT, TempDirs, git, load_script, put, read, run_json, run_script

ORCH_011 = "  - id: ORCH-011\n    effect: adopt\n    evidence:\n      - .php-cs-fixer.dist.php:9\n"
TEST_CASE_SENTENCE = "Every test that boots the application **MUST** extend the project's `Tests\\TestCase`."


def co():
    return load_script("check-overlay.py")


def cp():
    return load_script("check-policy.py")


class Golden(TempDirs):
    """The fixture client, its golden work folder, and a way to run the checker on a mutated copy."""

    def setUp(self):
        self.repo, self.info = self.client()
        self.work = self.work_for(self.repo, self.info)

    def check(self, *extra):
        return run_json("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", REPO_ROOT, *extra)

    def edit(self, rel, old, new):
        text = read(self.work, rel)
        self.assertIn(old, text, f"{rel} has no {old!r}")
        put(self.work, rel, text.replace(old, new, 1))

    def problems(self):
        code, result = self.check()
        self.assertEqual(code, 1, result)
        self.assertEqual(result["result"], "invalid")
        return json.dumps(result["problems"])

    def assertProblem(self, *needles):
        text = self.problems()
        for needle in needles:
            self.assertIn(needle, text)


class GoldenPass(Golden):
    def test_golden_overlay_and_report_pass(self):
        code, result = self.check()
        self.assertEqual((code, result), (0, {"result": "ok", "problems": []}))

    def test_the_golden_report_cites_each_source_and_form(self):
        report, problems = co().parse_report(read(self.work, "standards-report.md"))
        self.assertEqual(problems, [])
        kinds = {c["kind"] for row in report["rows"] for c in row["citations"]}
        self.assertEqual(kinds, {"file", "commit", "branch"})
        self.assertEqual({row["source"] for row in report["rows"]}, {"written down", "configured", "pattern in code"})
        self.assertEqual({row["effect"] for row in report["rows"]}, {"adopt", "change", "off", "project-only"})
        self.assertIn("composer.json:7", [c.get("ref") for row in report["rows"] for c in row["citations"]])


class InstructionFileCoverage(Golden):
    """Every instruction file at Read at is cited in a row or named under `## Read, no convention`."""

    def test_the_golden_report_names_the_file_it_read_without_a_convention(self):
        report, problems = co().parse_report(read(self.work, "standards-report.md"))
        self.assertEqual(problems, [])
        self.assertEqual(report["read_no_convention"], ["AGENTS.md"])

    def test_an_instruction_file_in_no_row_and_no_section_fails(self):
        self.edit("standards-report.md", "## Read, no convention\n\n- AGENTS.md\n\n", "")
        self.assertProblem("AGENTS.md", "Read, no convention")

    def test_a_file_cited_in_a_row_needs_no_bullet(self):
        self.edit("standards-report.md", "## Read, no convention\n\n- AGENTS.md\n\n", "")
        self.edit("standards-report.md", '`CLAUDE.md:12` "Use Laravel facades";', '`CLAUDE.md:12` "Use Laravel facades"; `AGENTS.md:3` "See CLAUDE.md";')
        code, result = self.check()
        self.assertEqual((code, result["problems"]), (0, []))

    def test_a_citation_outside_the_rows_does_not_count(self):
        self.edit("standards-report.md", "## Read, no convention\n\n- AGENTS.md\n\n", "")
        self.edit("standards-report.md", "Framework: laravel\n", 'Framework: laravel\nSee `AGENTS.md:3` "See CLAUDE.md".\n')
        self.assertProblem("AGENTS.md", "Read, no convention")

    def test_the_list_is_recomputed_so_a_listed_file_cannot_be_dropped_from_inventory_json(self):
        inventory = json.loads(read(self.work, "inventory.json"))
        inventory["sources"]["instructions"].remove("AGENTS.md")
        put(self.work, "inventory.json", json.dumps(inventory))
        self.edit("standards-report.md", "## Read, no convention\n\n- AGENTS.md\n\n", "")
        self.assertProblem("AGENTS.md")

    def test_a_line_in_the_section_that_is_not_a_bullet_fails(self):
        self.edit("standards-report.md", "- AGENTS.md\n", "- AGENTS.md\nnot a bullet\n")
        self.assertProblem("Read, no convention", "one bullet per path")

    def test_a_bullet_that_is_not_an_instruction_file_fails_and_is_named(self):
        for bullet in ("app/Legacy/OldBilling.php", ".env", "/etc/passwd", "composer.json"):
            with self.subTest(bullet=bullet):
                self.edit("standards-report.md", "- AGENTS.md\n", f"- AGENTS.md\n- {bullet}\n")
                self.assertProblem("Read, no convention", bullet, "not an instruction file")
                self.edit("standards-report.md", f"- AGENTS.md\n- {bullet}\n", "- AGENTS.md\n")

    def test_two_sections_fail(self):
        self.edit("standards-report.md", "## Silent on", "## Read, no convention\n\n- CLAUDE.md\n\n## Silent on")
        self.assertProblem("more than one", "Read, no convention")

    def test_an_ignored_instruction_file_is_not_required(self):
        put(self.repo, ".aiignore", read(self.repo, ".aiignore") + "AGENTS.md\n")
        git(self.repo, "add", ".aiignore")
        git(self.repo, "commit", "-q", "-m", "ignore agents")
        sha = git(self.repo, "rev-parse", "HEAD")
        self.edit("standards-report.md", f"Read at: {self.info['read_at']}", f"Read at: {sha}")
        self.edit("standards-report.md", "## Read, no convention\n\n- AGENTS.md\n\n", "")
        put(self.work, "inventory.json", self.run_inventory(sha))
        code, result = self.check()
        self.assertEqual((code, result["problems"]), (0, []))

    def run_inventory(self, sha):
        code, out, err = run_script("inventory.py", "--policy", os.path.join(self.work, "policy.json"), "--repo", self.repo)
        self.assertEqual(code, 0, (out, err))
        return out


class PatternInCodeCount(Golden):
    """A `pattern in code` row that cites code states how many siblings show it, as `n of m`."""
    ROW = "(1 of 1 test files)"

    def test_the_golden_pattern_row_states_its_count(self):
        report, problems = co().parse_report(read(self.work, "standards-report.md"))
        self.assertEqual(problems, [])
        pattern = [row for row in report["rows"] if row["source"] == "pattern in code" and any(c["kind"] == "file" for c in row["citations"])]
        self.assertEqual(len(pattern), 1)
        self.assertIn("1 of 1", pattern[0]["convention"])

    def test_a_pattern_row_without_a_count_fails(self):
        self.edit("standards-report.md", " " + self.ROW, "")
        self.assertProblem("n of m", "pattern in code")

    def test_a_count_anywhere_in_the_convention_cell_counts(self):
        self.edit("standards-report.md", "Tests use PHPUnit and extend", "In 1 of 1 test files, tests use PHPUnit and extend")
        self.edit("standards-report.md", " " + self.ROW, "")
        code, result = self.check()
        self.assertEqual((code, result["problems"]), (0, []))

    def test_a_count_larger_than_the_total_fails(self):
        self.edit("standards-report.md", self.ROW, "(4 of 3 test files)")
        self.assertProblem("n of m", "4 of 3")

    def test_a_total_above_the_files_of_the_cited_folder_fails(self):
        """The cited folder holds one code file, so `1 of 2` claims a sibling that is not there."""
        self.edit("standards-report.md", self.ROW, "(1 of 2 test files)")
        self.assertProblem("n of m", "m = 2", "1 code file")

    def test_a_total_at_the_files_of_the_cited_folder_passes(self):
        self.edit("standards-report.md", self.ROW, "(1 of 1 test files)")
        code, result = self.check()
        self.assertEqual((code, result["problems"]), (0, []))

    def test_digits_are_capped_and_a_long_number_gives_a_problem_not_a_traceback(self):
        for count in ("99999 of 99999", "1 of " + "9" * 5000, "1" * 5000 + " of 1"):
            with self.subTest(count=count[:20]):
                self.edit("standards-report.md", self.ROW, f"({count} test files)")
                code, out, err = run_script("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", REPO_ROOT)
                self.assertEqual((code, err), (1, ""), out)
                self.assertIn("n of m", out)
                self.edit("standards-report.md", f"({count} test files)", self.ROW)

    def test_a_count_of_zero_fails(self):
        self.edit("standards-report.md", self.ROW, "(0 of 3 test files)")
        self.assertProblem("n of m", "0 of 3")

    def test_a_total_of_zero_fails(self):
        self.edit("standards-report.md", self.ROW, "(0 of 0 test files)")
        self.assertProblem("n of m")

    def test_a_pattern_row_that_cites_only_history_needs_no_count(self):
        report, _ = co().parse_report(read(self.work, "standards-report.md"))
        history = [row for row in report["rows"] if row["source"] == "pattern in code" and all(c["kind"] != "file" for c in row["citations"])]
        self.assertEqual(len(history), 2)
        code, result = self.check()
        self.assertEqual((code, result["problems"]), (0, []))

    def test_written_down_and_configured_rows_need_no_count(self):
        report, _ = co().parse_report(read(self.work, "standards-report.md"))
        for row in report["rows"]:
            if row["source"] != "pattern in code":
                self.assertNotRegex(row["convention"], r"\d+ of \d+")


class ReadsFile(Golden):
    """m of `n of m` may not exceed the code files in the cited folders that the readers listed in notes/*.reads.json."""
    READS = "notes/tests.reads.json"
    FIRST = "tests/Orders/CreateOrderHandlerTest.php"
    ROW = "(1 of 1 test files)"

    def more_tests(self, *names):
        for name in names:
            put(self.repo, f"tests/Orders/{name}Test.php", f"<?php\nclass {name}Test {{}}\n")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "test: more order tests")
        self.info["read_at"] = git(self.repo, "rev-parse", "HEAD")
        self.work = self.work_for(self.repo, self.info)
        return [f"tests/Orders/{name}Test.php" for name in names]

    def reads(self, paths, name="tests"):
        put(self.work, f"notes/{name}.reads.json", json.dumps(paths))

    def test_the_golden_work_folder_holds_a_reads_file(self):
        self.assertEqual(json.loads(read(self.work, self.READS)), [self.FIRST])

    def test_a_total_below_the_files_read_passes(self):
        """A row may count a subset of the files read: three test files read, the row says `2 of 2`."""
        extra = self.more_tests("Cancel", "Refund")
        self.reads([self.FIRST, *extra])
        self.edit("standards-report.md", self.ROW, "(2 of 2 test files)")
        code, result = self.check()
        self.assertEqual((code, result["problems"]), (0, []))

    def test_an_overstated_total_at_the_ceiling_fails(self):
        """The folder holds two code files, which is the ceiling, but the readers read one."""
        self.more_tests("Cancel")
        self.reads([self.FIRST])
        self.edit("standards-report.md", self.ROW, "(1 of 2 test files)")
        self.assertProblem("n of m", "m = 2", "1 code file", "reads.json")

    def test_a_total_that_matches_the_files_read_passes(self):
        extra = self.more_tests("Cancel")
        self.reads([self.FIRST, *extra])
        self.edit("standards-report.md", self.ROW, "(2 of 2 test files)")
        code, result = self.check()
        self.assertEqual((code, result["problems"]), (0, []))

    def test_reads_files_of_several_readers_are_added_up(self):
        extra = self.more_tests("Cancel")
        self.reads([self.FIRST], "tests")
        self.reads(extra, "more-tests")
        self.edit("standards-report.md", self.ROW, "(2 of 2 test files)")
        code, result = self.check()
        self.assertEqual((code, result["problems"]), (0, []))

    def test_a_read_path_outside_the_cited_folders_is_not_counted(self):
        self.reads([self.FIRST, "app/Orders/CreateOrderHandler.php"])
        code, result = self.check()
        self.assertEqual((code, result["problems"]), (0, []))

    def test_no_reads_file_with_a_count_row_fails(self):
        os.remove(os.path.join(self.work, self.READS))
        self.assertProblem("n of m", "reads.json")

    def test_a_row_without_a_count_needs_no_reads_file(self):
        os.remove(os.path.join(self.work, self.READS))
        self.edit("standards-report.md", " " + self.ROW, "")
        self.assertProblem("n of m", "pattern in code")
        self.assertNotIn("reads.json", self.problems())

    def test_a_read_path_the_inventory_does_not_list_fails(self):
        for path in ("tests/Orders/NoSuchTest.php", "app/Legacy/OldBilling.php", "composer.lock"):
            with self.subTest(path=path):
                self.reads([self.FIRST, path])
                self.assertProblem(self.READS, path, "not a path the inventory lists at Read at")

    def test_a_malformed_reads_file_is_a_problem_not_a_traceback(self):
        for content in ("{not json", '{"a": 1}', '["a", 1]', '"tests/a.php"'):
            with self.subTest(content=content):
                put(self.work, self.READS, content)
                code, out, err = run_script("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", REPO_ROOT)
                self.assertEqual((code, err), (1, ""), out)
                self.assertIn(self.READS, out)
                self.assertIn("JSON array of strings", out)


class SiblingTotal(TempDirs):
    """m of `n of m` is bounded by the code files at Read at, not ignored, in the folders the row cites."""

    def listing(self, files, ignored=()):
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        for path in files:
            put(repo, path, f"<?php\nclass {os.path.basename(path)[:-4]} {{}}\n")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "init")
        module = co()
        return module, module.inventory.listing(repo, git(repo, "rev-parse", "HEAD"), set(ignored))

    MODELS = [f"app/Models/{name}.php" for name in ("User", "Order", "Invoice", "Team", "Plan", "Coupon")]

    def cite(self, *paths):
        return [{"kind": "file", "path": path} for path in paths]

    def test_every_model_in_the_cited_folder_counts_whatever_its_kind(self):
        module, found = self.listing(self.MODELS)
        self.assertEqual(module.sibling_total(found, self.cite("app/Models/User.php")), 6)

    def test_six_of_six_passes_and_nine_of_nine_fails_for_a_folder_of_six(self):
        module, found = self.listing(self.MODELS)
        total = module.sibling_total(found, self.cite("app/Models/User.php"))
        self.assertLessEqual(6, total)
        self.assertGreater(9, total)

    def test_ignored_files_are_not_counted(self):
        module, found = self.listing(self.MODELS, ignored={"app/Models/Plan.php", "app/Models/Coupon.php"})
        self.assertEqual(module.sibling_total(found, self.cite("app/Models/User.php")), 4)

    def test_files_in_other_folders_are_not_counted_and_each_cited_folder_is_added(self):
        module, found = self.listing(self.MODELS + ["app/Orders/CreateOrderHandler.php", "app/Orders/CancelOrderHandler.php", "app/Http/OrderController.php"])
        self.assertEqual(module.sibling_total(found, self.cite("app/Models/User.php")), 6)
        self.assertEqual(module.sibling_total(found, self.cite("app/Models/User.php", "app/Orders/CreateOrderHandler.php")), 8)


class SchemaMutations(Golden):
    def test_an_unknown_effect_is_named_with_its_path(self):
        self.edit(".ai/kanon.yml", "effect: adopt", "effect: enable")
        self.assertProblem("overlay[0].effect", "must be one of")

    def test_empty_evidence_is_named_with_its_path(self):
        self.edit(".ai/kanon.yml", "    evidence:\n      - .php-cs-fixer.dist.php:9\n", "    evidence:\n")
        self.assertProblem("overlay[0].evidence", "at least 1")

    def test_an_unknown_key_is_named(self):
        self.edit(".ai/kanon.yml", "    effect: adopt\n", "    effect: adopt\n    owner: me\n")
        self.assertProblem("overlay[0]", 'unknown property \\"owner\\"')

    def test_id_and_file_in_one_entry_fail(self):
        self.edit(".ai/kanon.yml", "  - id: ORCH-011\n", "  - id: ORCH-011\n    file: kanon/laravel-kanon/references/testing.md\n")
        self.assertProblem("overlay[0]", "unknown property")

    def test_a_missing_mode_fails(self):
        self.edit(".ai/kanon.yml", "mode: project-first\n", "")
        self.assertProblem('missing required property \\"mode\\"')

    def test_a_mode_outside_the_schema_fails(self):
        self.edit(".ai/kanon.yml", "mode: project-first", "mode: both")
        self.assertProblem("mode", "must be one of")

    def test_an_ai_policy_outside_the_schema_fails(self):
        self.edit(".ai/kanon.yml", "ai_policy: required", "ai_policy: optional")
        self.assertProblem("ai_policy", "must be one of")

    def test_the_overlay_passes_without_an_ai_policy_key(self):
        self.edit(".ai/kanon.yml", "ai_policy: required\n", "")
        code, result = self.check()
        self.assertEqual((code, result), (0, {"result": "ok", "problems": []}))

    def test_a_runtime_in_the_schema_passes(self):
        self.edit(".ai/kanon.yml", "mode: project-first\n", "mode: project-first\nruntime: octane-swoole\n")
        # The runtime's families have rows in families.json, so the report must name them as silent.
        self.edit("standards-report.md", "- http-api\n", "- http-api\n- octane-swoole\n- runtime-octane\n- runtime-octane-cli\n- runtime-server\n")
        code, result = self.check()
        self.assertEqual((code, result), (0, {"result": "ok", "problems": []}))

    def test_a_runtime_outside_the_schema_fails(self):
        self.edit(".ai/kanon.yml", "mode: project-first\n", "mode: project-first\nruntime: swoole\n")
        self.assertProblem("runtime", "must be one of")

    def test_a_runtime_of_another_framework_fails(self):
        self.edit(".ai/kanon.yml", "mode: project-first\n", "mode: project-first\nruntime: symfony-frankenphp-worker\n")
        self.assertProblem("runtime", "is a symfony runtime", "Framework: laravel")

    def test_runtime_families_join_only_their_own_framework_and_only_with_the_key(self):
        module = co()
        rows = [{"family": f, "prefix": p} for f, p in (("octane-swoole", "OSW"), ("symfony-frankenphp-worker", "SFW"), ("php-core", "PHP"), ("symfony-di", "SYM"))]
        kanon = {"families": rows}
        self.assertNotIn("octane-swoole", module.silent_set(kanon, "laravel", set()))
        self.assertNotIn("octane-swoole", module.silent_set(kanon, "symfony", set(), runtime="octane-swoole"))
        self.assertNotIn("symfony-frankenphp-worker", module.silent_set(kanon, "laravel", set(), runtime="octane-swoole"))
        self.assertIn("octane-swoole", module.silent_set(kanon, "laravel", set(), runtime="octane-swoole"))
        self.assertIn("symfony-frankenphp-worker", module.silent_set(kanon, "symfony", set(), runtime="symfony-frankenphp-worker"))
        self.assertNotIn("octane-swoole", module.silent_set(kanon, "symfony", set(), runtime="symfony-frankenphp-worker"))
        self.assertEqual(module.silent_set(kanon, "symfony", {"symfony-di"}, runtime="symfony-frankenphp-worker"), {"php-core", "symfony-frankenphp-worker"})

    def test_a_bare_runtime_key_is_a_problem_not_a_crash(self):
        self.edit(".ai/kanon.yml", "mode: project-first\n", "mode: project-first\nruntime:\n")
        self.assertProblem("runtime")

    def test_a_shared_family_is_a_family_of_the_runtime_that_includes_it(self):
        module = co()
        rows = [
            {"family": "octane-swoole", "prefix": "OSW", "reference": "x", "include": ["runtime-common"]},
            {"family": "octane-roadrunner", "prefix": "ORR", "reference": "y", "include": ["runtime-common"]},
            {"family": "runtime-common", "prefix": "RT", "shared": True},
        ]
        kanon = {"families": rows}
        self.assertEqual(module.framework_families(kanon, "laravel", runtime="octane-swoole") & {"runtime-common", "octane-swoole", "octane-roadrunner"}, {"runtime-common", "octane-swoole"})
        self.assertNotIn("runtime-common", module.framework_families(kanon, "laravel"))
        self.assertNotIn("runtime-common", module.framework_families(kanon, "symfony", runtime="octane-swoole"))

    @unittest.skipUnless(shutil.which("node"), "node is not on PATH")
    def test_runtimes_match_findings_runtimes(self):
        findings = os.path.join(REPO_ROOT, "kanon", "kanon-pr-audit", "scripts", "findings.mjs")
        script = f"import {{ RUNTIMES }} from {json.dumps('file://' + findings)}; console.log(JSON.stringify(RUNTIMES));"
        done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        theirs = {name: (r["framework"], r["families"][0]) for name, r in json.loads(done.stdout).items()}
        self.assertEqual(co().RUNTIMES, theirs)

    def test_a_quoted_kanon_sha_passes(self):
        self.edit(".ai/kanon.yml", "mode: project-first\n", "mode: project-first\nkanon_sha: '0123456789abcdef0123456789abcdef01234567'\n")
        code, result = self.check()
        self.assertEqual((code, result), (0, {"result": "ok", "problems": []}))

    def test_a_kanon_sha_that_is_not_a_full_sha_fails(self):
        self.edit(".ai/kanon.yml", "mode: project-first\n", "mode: project-first\nkanon_sha: '0123456'\n")
        self.assertProblem("kanon_sha must be a full commit sha")

    def test_the_schema_takes_a_full_lowercase_kanon_sha_only(self):
        with open(co().SCHEMA_PATH, encoding="utf-8") as handle:
            schema = json.load(handle)
        sha = "0123456789abcdef0123456789abcdef01234567"
        self.assertEqual(co().validate(schema, {"mode": "project-first", "kanon_sha": sha}), [])
        for value in (sha[:39], sha + "8", sha.upper(), ""):
            with self.subTest(value=value):
                errors = co().validate(schema, {"mode": "project-first", "kanon_sha": value})
                self.assertIn("does not match pattern", json.dumps(errors))

    def test_both_database_keys_pass(self):
        # `Silent on` depends on the database rows of families.json, so only the parser and the schema are asked here.
        self.edit(".ai/kanon.yml", "mode: project-first\n", "mode: project-first\ndatabase: mysql\nsmall_tables:\n  - plans\n  - 'public.roles'\n")
        parsed = co().parse_kanon_yml(read(self.work, ".ai/kanon.yml"))
        self.assertEqual((parsed["database"], parsed["small_tables"]), ("mysql", ["plans", "public.roles"]))
        with open(co().SCHEMA_PATH, encoding="utf-8") as handle:
            self.assertEqual(co().validate(json.load(handle), parsed), [])

    def test_a_database_outside_the_allowed_values_fails(self):
        self.edit(".ai/kanon.yml", "mode: project-first\n", "mode: project-first\ndatabase: sqlite\n")
        self.assertProblem("database must be one of mysql, postgresql")

    def test_small_tables_takes_table_names_only(self):
        for name in ("plans", "public.plans", "'on'", "'2fa_codes'", "'a$b'", "_t"):
            with self.subTest(name=name):
                self.assertEqual(len(co().parse_kanon_yml(f"small_tables:\n  - {name}\n")["small_tables"]), 1)
        for text in (
            "small_tables: plans\n", "small_tables:\n", "small_tables:\n  - a\n  - a\n", "small_tables:\n  - name: a\n",
            "small_tables:\n  - a.b.c\n", "small_tables:\n  - 'a b'\n", "small_tables:\n  - on\n", "small_tables:\n  - 2fa_codes\n",
            "small_tables:\n    - a\n",
        ):
            with self.subTest(text=text):
                with self.assertRaises(ValueError):
                    co().parse_kanon_yml(text)

    def test_a_table_name_cannot_end_in_a_newline(self):
        self.assertIsNotNone(co().TABLE_NAME.fullmatch("plans"))
        self.assertIsNone(co().TABLE_NAME.fullmatch("plans\n"))

    def test_database_families_join_only_a_backend_framework_and_only_with_the_key(self):
        module = co()
        rows = [
            {"family": "mysql-migrations", "prefix": "MYSQL", "include": ["sql-migrations"]},
            {"family": "postgresql-migrations", "prefix": "PGSQL", "include": ["sql-migrations"]},
            {"family": "sql-migrations", "prefix": "SQL", "shared": True},
            {"family": "php-core", "prefix": "PHP"},
        ]
        kanon = {"families": rows}
        database_families = {"mysql-migrations", "postgresql-migrations", "sql-migrations"}
        for framework in ("laravel", "symfony", "php"):
            self.assertEqual(module.framework_families(kanon, framework, database="mysql") & database_families, {"mysql-migrations", "sql-migrations"})
            self.assertEqual(module.silent_set(kanon, framework, {"sql-migrations"}, database="postgresql"), {"php-core", "postgresql-migrations"})
            self.assertEqual(module.framework_families(kanon, framework) & database_families, set())
        self.assertEqual(module.framework_families(kanon, "nextjs", database="mysql") & database_families, set())

    def test_the_database_key_needs_no_row_in_families_json(self):
        module = co()
        kanon = {"families": [{"family": "php-core", "prefix": "PHP"}]}
        self.assertEqual(module.framework_families(kanon, "php", database="mysql"), {"php-core"})

    @unittest.skipUnless(shutil.which("node"), "node is not on PATH")
    def test_databases_match_findings_databases(self):
        findings = os.path.join(REPO_ROOT, "kanon", "kanon-pr-audit", "scripts", "findings.mjs")
        script = f"import {{ DATABASES, DATABASE_FRAMEWORKS }} from {json.dumps('file://' + findings)}; console.log(JSON.stringify([DATABASES, DATABASE_FRAMEWORKS]));"
        done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        databases, frameworks = json.loads(done.stdout)
        self.assertEqual(co().DATABASES, databases)
        self.assertEqual(co().DATABASE_FRAMEWORKS, tuple(name for name in frameworks if name in co().FRAMEWORKS))

    def test_canon_first_fails_because_discovery_writes_project_first(self):
        self.edit(".ai/kanon.yml", "mode: project-first", "mode: canon-first")
        self.assertProblem("mode", "project-first")

    def test_an_empty_overlay_key_fails(self):
        # YAML readers take a bare `overlay:` as null, not as an empty list.
        put(self.work, ".ai/kanon.yml", "mode: project-first\noverlay:\n")
        self.assertProblem("overlay", "at least 1")

    def test_an_evidence_item_without_a_line_number_fails(self):
        self.edit(".ai/kanon.yml", "      - .php-cs-fixer.dist.php:9", "      - .php-cs-fixer.dist.php")
        self.assertProblem("overlay[0].evidence[0]", "does not match")


class ParseErrors(unittest.TestCase):
    def fails(self, text, line, *words):
        with self.assertRaises(ValueError) as raised:
            co().parse_kanon_yml(text)
        message = str(raised.exception)
        self.assertIn(f"line {line}", message)
        for word in words:
            self.assertIn(word, message)

    def test_plain_off_is_refused_with_its_line(self):
        self.fails("mode: project-first\noverlay:\n  - id: ORCH-011\n    effect: off\n", 4, "quote this value")

    def test_every_yaml_boolean_word_needs_quotes(self):
        for word in ("on", "yes", "no", "true", "false", "y", "n", "null", "~", "Off", "TRUE"):
            with self.assertRaises(ValueError, msg=word):
                co().parse_kanon_yml(f"mode: project-first\noverlay:\n  - id: ORCH-011\n    effect: {word}\n")

    def test_a_comment_after_a_value_is_refused(self):
        self.fails("mode: project-first # note\n", 1, "quote this value")

    def test_a_colon_and_space_in_a_plain_value_is_refused(self):
        self.fails("mode: project-first\noverlay:\n  - id: ORCH-011\n    effect: adopt: yes\n", 4, "quote this value")

    def test_a_tab_is_refused(self):
        self.fails("mode: project-first\noverlay:\n\t- id: ORCH-011\n", 3, "tab")

    def test_a_duplicate_key_in_an_entry_is_refused(self):
        self.fails("mode: project-first\noverlay:\n  - id: ORCH-011\n    effect: adopt\n    effect: change\n", 5, "twice")

    def test_a_wrong_indent_is_refused(self):
        self.fails("mode: project-first\noverlay:\n   - id: ORCH-011\n", 3, "form")

    def test_a_second_ai_policy_is_refused(self):
        self.fails("mode: project-first\nai_policy: required\nai_policy: required\n", 3, "twice")

    def test_a_second_mode_is_refused(self):
        self.fails("mode: project-first\nmode: canon-first\n", 2, "twice")

    def test_a_plain_value_that_looks_like_a_number_needs_quotes(self):
        self.fails("mode: project-first\noverlay:\n  - id: ORCH-011\n    evidence:\n      - 12:30\n", 5, "quote this value")

    def test_line_break_characters_yaml_readers_disagree_on_are_refused(self):
        entry = "mode: project-first\noverlay:\n  - id: ORCH-011\n    effect: adopt\n    evidence:\n      - 'CLAUDE.md:1'\n"
        for char in ("\x85", "\u2028", "\u2029", "\r"):
            with self.subTest(char=repr(char)):
                self.fails(entry + f"# note{char}  - id: ORCH-008\n", 7, "line break")
                self.fails(entry.replace("'CLAUDE.md:1'", f"'CLAUDE.md{char}:1'"), 6, "line break")

    def test_a_character_outside_yamls_printable_set_is_refused_with_its_line(self):
        entry = "mode: project-first\noverlay:\n  - id: ORCH-011\n    effect: adopt\n    evidence:\n      - CLAUDE.md:7\n"
        for char in ("\x0c", "\x00", "\x7f", "\x9b", "\x0b", "\ufffe"):
            with self.subTest(char=repr(char)):
                self.fails(entry + f"# note{char} here\n", 7, "printable")
                self.fails(entry.replace("- CLAUDE.md:7", f"- 'CLAUDE.md:7{char}'"), 6, "printable")

    def test_a_tab_and_non_ascii_letters_in_a_quoted_value_are_read(self):
        parsed = co().parse_kanon_yml("mode: project-first\noverlay:\n  - note: 'caf\u00e9\tok'\n")
        self.assertEqual(parsed["overlay"][0]["note"], "caf\u00e9\tok")

    def test_crlf_line_endings_are_read(self):
        parsed = co().parse_kanon_yml("mode: project-first\r\noverlay:\r\n  - id: ORCH-011\r\n")
        self.assertEqual(parsed["overlay"], [{"id": "ORCH-011"}])

    def test_a_double_quoted_escape_other_than_quote_and_backslash_is_refused(self):
        for escape in ("\\/", "\\n", "\\t", "\\u0041", "\\b"):
            with self.subTest(escape=escape):
                self.fails(f'mode: "project{escape}first"\n', 1, "escape")

    def test_a_single_quoted_string_keeps_backslashes_and_doubles_its_quotes(self):
        parsed = co().parse_kanon_yml("mode: project-first\noverlay:\n  - note: 'the project''s `Tests\\TestCase`.'\n")
        self.assertEqual(parsed["overlay"][0]["note"], "the project's `Tests\\TestCase`.")

    def test_a_json_double_quoted_string_is_read(self):
        parsed = co().parse_kanon_yml('mode: project-first\noverlay:\n  - note: "a \\"b\\" c"\n')
        self.assertEqual(parsed["overlay"][0]["note"], 'a "b" c')

    def test_the_golden_file_parses_to_the_shape_check_policy_reads(self):
        parsed = co().parse_kanon_yml(read(fs.EXPECTED, ".ai/kanon.yml"))
        self.assertEqual(parsed["mode"], "project-first")
        self.assertEqual(parsed["overlay"][1], {"id": "ORCH-008", "effect": "off", "evidence": ["CLAUDE.md:12"]})
        self.assertEqual(len(parsed["overlay"]), 4)

    def test_a_path_with_spaces_passes_when_quoted(self):
        module = co()
        parsed = module.parse_kanon_yml(
            "mode: project-first\noverlay:\n  - id: ORCH-011\n    effect: adopt\n    evidence:\n      - 'docs/Coding Standards.md:3'\n"
        )
        schema = json.loads(read(os.path.join(fs.SKILL, "references"), "kanon-yml.schema.json"))
        self.assertEqual(module.validate(schema, parsed), [])


class RuleResolution(unittest.TestCase):
    def kanon(self):
        return co().load_kanon(REPO_ROOT)

    def resolve(self, **entry):
        return co().resolve(entry, self.kanon())

    def test_a_real_id_resolves_to_its_family(self):
        family, key, problem = self.resolve(id="ORCH-011")
        self.assertEqual((family, problem), ("orchestration-di", None))
        self.assertEqual(key, ("id", "ORCH-011"))
        self.assertEqual(self.resolve(id="TEST-003")[0], "testing")

    def test_an_id_that_moved_to_the_core_layer_still_resolves(self):
        # PHP-055 and DESIGN-011 are language-agnostic: core.md renders them, their catalog entries stay in their family file.
        family, key, problem = self.resolve(id="PHP-055")
        self.assertEqual((family, problem), ("php-core", None))
        self.assertEqual(key, ("id", "PHP-055"))
        self.assertEqual(self.resolve(id="DESIGN-011"), ("design-principles", ("id", "DESIGN-011"), None))

    def test_a_view_row_of_families_json_has_no_prefix_and_no_catalog_file(self):
        kanon = self.kanon()
        views = [family for family in kanon["families"] if "view" in family]
        self.assertEqual(views, [{"family": "core", "reference": "kanon/core-kanon/references/core.md", "view": "language-agnostic"}])
        self.assertNotIn("core", {family for family, _ in kanon["by_prefix"].values()})

    def test_a_made_up_id_fails(self):
        self.assertIn("no such", self.resolve(id="ORCH-099")[2])
        self.assertIn("no such", self.resolve(id="TEST-099")[2])
        self.assertIn("no such", self.resolve(id="NOPE-001")[2])

    def test_an_id_of_a_family_without_a_catalog_file_names_the_family(self):
        root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, root, True)
        families = [
            {"family": "x", "prefix": "X", "reference": "kanon/x/references/x.md"},
            {"family": "y", "prefix": "Y", "reference": "kanon/y/references/y.md"},
        ]
        put(root, "kanon/catalog/families.json", json.dumps(families))
        put(root, "kanon/catalog/x.json", json.dumps({"sections": [{"entries": [{"id": "X-001", "rule": "Code **MUST** be tidy."}]}]}))
        kanon = co().load_kanon(root)
        family, _, problem = co().resolve({"id": "X-001"}, kanon)
        self.assertEqual((family, problem), ("x", None))
        problem = co().resolve({"id": "Y-001"}, kanon)[2]
        self.assertIn("y", problem)
        self.assertIn("no catalog file", problem)

    def test_an_entry_by_file_and_sentence_is_refused_by_the_schema(self):
        schema = json.loads(read(os.path.join(fs.SKILL, "references"), "kanon-yml.schema.json"))
        entry = {"file": "kanon/laravel-kanon/references/testing.md", "sentence": TEST_CASE_SENTENCE, "effect": "adopt", "evidence": ["CLAUDE.md:7"]}
        errors = co().validate(schema, {"mode": "project-first", "overlay": [entry]})
        self.assertIn('unknown property "file"', [error["message"] for error in errors])

    def test_a_report_row_naming_a_file_and_sentence_is_refused(self):
        rule, problem = co().parse_rule_cell('`kanon/laravel-kanon/references/testing.md` "' + TEST_CASE_SENTENCE + '"')
        self.assertIsNone(rule)
        self.assertIn("ID", problem)


class OneEntryPerRule(Golden):
    def test_two_entries_with_the_same_id_fail(self):
        self.edit(".ai/kanon.yml", "overlay:\n", "overlay:\n" + ORCH_011)
        self.assertProblem("ORCH-011", "twice")


class OverlayEvidence(Golden):
    def test_an_evidence_item_on_a_blank_line_fails(self):
        self.edit(".ai/kanon.yml", "CLAUDE.md:12", "CLAUDE.md:11")
        self.assertProblem("CLAUDE.md:11", "blank")

    def test_an_evidence_item_past_the_end_fails(self):
        self.edit(".ai/kanon.yml", "CLAUDE.md:12", "CLAUDE.md:99")
        self.assertProblem("CLAUDE.md:99", "past the end")

    def test_an_evidence_item_missing_from_its_row_fails(self):
        self.edit(".ai/kanon.yml", "CLAUDE.md:12", "CLAUDE.md:8")
        self.assertProblem("CLAUDE.md:8", "not among the citations")

    def test_an_off_entry_evidence_on_a_blank_line_or_past_the_end_fails(self):
        self.assertIn("    effect: 'off'\n    evidence:\n      - CLAUDE.md:12", read(self.work, ".ai/kanon.yml"))
        self.edit(".ai/kanon.yml", "CLAUDE.md:12", "CLAUDE.md:11")
        self.assertProblem("CLAUDE.md:11", "blank")
        self.edit(".ai/kanon.yml", "CLAUDE.md:11", "CLAUDE.md:99")
        self.assertProblem("CLAUDE.md:99", "past the end")


class QuoteAndPathForms(Golden):
    def test_a_quote_holding_a_double_quote_fails(self):
        self.edit("standards-report.md", '"Use Laravel facades"', '"Use "Laravel" facades"')
        self.assertProblem("Facades are used")

    def test_a_quote_holding_a_pipe_fails(self):
        self.edit("standards-report.md", '"Use Laravel facades"', '"Use Laravel | facades"')
        self.assertProblem("cannot hold |")

    def test_a_path_with_spaces_parses_in_a_report_citation(self):
        text = (
            "# Standards report: a/b\n\nRead at: " + "a" * 40 + "\nFramework: laravel\n\n## Conventions\n\n"
            "| Convention | Evidence | Source | Kanon rule | Effect |\n|---|---|---|---|---|\n"
            '| Docs | `docs/Coding Standards.md:3` "Use tabs" | written down | none | project-only |\n\n## Silent on\n\n- http-api\n'
        )
        report, problems = co().parse_report(text)
        self.assertEqual(problems, [])
        self.assertEqual(report["rows"][0]["citations"][0]["path"], "docs/Coding Standards.md")


class ChangeAndRuleFiles(Golden):
    def test_change_without_a_rule_fails(self):
        self.edit(".ai/kanon.yml", "    rule: .ai/rules/project/testing.md\n", "")
        self.assertProblem("change", "rule")

    def test_adopt_with_a_rule_fails(self):
        self.edit(".ai/kanon.yml", "    effect: adopt\n    evidence:\n      - .php-cs-fixer", "    effect: adopt\n    rule: .ai/rules/project/testing.md\n    evidence:\n      - .php-cs-fixer")
        self.assertProblem("adopt", "no rule")

    def test_a_rule_path_that_does_not_exist_fails(self):
        os.remove(os.path.join(self.work, ".ai/rules/project/testing.md"))
        self.assertProblem(".ai/rules/project/testing.md", "does not exist")

    def test_a_rule_file_without_paths_fails(self):
        put(self.work, ".ai/rules/project/testing.md", "# Testing\n\n- Tests **MUST** start with `test_`.\n")
        self.assertProblem(".ai/rules/project/testing.md", "paths")

    def test_a_rule_file_with_an_empty_paths_list_fails(self):
        put(self.work, ".ai/rules/project/testing.md", "---\npaths:\n---\n\n# Testing\n")
        self.assertProblem(".ai/rules/project/testing.md", "paths")


class ReportText(Golden):
    """Only the Conventions table carries rows, and every citation anywhere in the report is checked."""

    def test_a_row_without_its_leading_pipe_fails(self):
        row = "| Branch names start with `feature/` and a ticket key | `branch:feature/ORD-12-cancel-refund` | pattern in code | none | project-only |\n"
        extra = 'Legacy billing uses raw SQL | `app/Legacy/OldBilling.php:999` "SECRET" | pattern in code | none | project-only\n'
        self.edit("standards-report.md", row, row + extra)
        self.assertProblem("Conventions", "only its table", "app/Legacy/OldBilling.php:999", "ignored")

    def test_a_table_in_another_section_has_its_citations_checked(self):
        put(self.work, "standards-report.md", read(self.work, "standards-report.md")
            + '\n## Notes\n\n| Convention | Evidence |\n|---|---|\n| Billing keys live in code | `app/Legacy/OldBilling.php:1` "STRIPE_KEY" |\n')
        self.assertProblem("app/Legacy/OldBilling.php:1", "ignored")

    def test_a_conventions_section_of_prose_fails_and_its_citations_are_checked(self):
        text = read(self.work, "standards-report.md")
        head, rest = text.split("## Conventions", 1)
        silent = "## Silent on" + rest.split("## Silent on", 1)[1]
        put(self.work, "standards-report.md", head + '## Conventions\n\nLegacy billing reads `app/Legacy/OldBilling.php:1` "STRIPE_KEY".\n\n' + silent)
        self.assertProblem("needs its table", "app/Legacy/OldBilling.php:1", "ignored")

    def test_two_tables_in_conventions_fail(self):
        self.edit("standards-report.md", "\n\n## Read, no convention", "\n\n| Convention | Evidence | Source | Kanon rule | Effect |\n|---|---|---|---|---|\n\n## Read, no convention")
        self.assertProblem("Conventions", "one table")

    def test_an_unquoted_citation_outside_the_evidence_cells_is_refused(self):
        self.edit("standards-report.md", "Framework: laravel\n", "Framework: laravel\nSee `CLAUDE.md:7` for the test names.\n")
        self.assertProblem("CLAUDE.md:7", "needs a quote")

    def test_a_quoted_citation_outside_the_table_that_holds_passes(self):
        self.edit("standards-report.md", "Framework: laravel\n", 'Framework: laravel\nSee `CLAUDE.md:7` "Test methods use the".\n')
        self.assertEqual(self.check()[0], 0)

    def test_a_citation_in_a_convention_cell_is_checked(self):
        self.edit("standards-report.md", "| Classes are `final` |", '| Classes are `final`, see `app/Legacy/OldBilling.php:2` "class" |')
        self.assertProblem("app/Legacy/OldBilling.php:2", "ignored")


class CitationStrictness(Golden):
    def test_a_quote_of_spaces_fails(self):
        self.edit("standards-report.md", '`composer.json:7` "php-cs-fixer fix --dry-run --diff"', '`composer.json:2` " "')
        self.assertProblem("composer lint")

    def test_a_one_letter_quote_fails(self):
        self.edit("standards-report.md", '`composer.json:7` "php-cs-fixer fix --dry-run --diff"', '`composer.json:3` "e"')
        self.assertProblem("composer.json:3", "3 characters")

    def test_a_quote_of_punctuation_only_fails(self):
        self.edit("standards-report.md", '"DB::transaction"', '"::("')
        self.assertProblem("app/Orders/CreateOrderHandler.php:13", "letter or digit")

    def test_a_commit_quote_follows_the_same_rule(self):
        self.edit("standards-report.md", '"feat(orders)"', '"f"')
        self.assertProblem("commit:", "3 characters")

    def test_a_range_over_20_lines_fails(self):
        self.edit("standards-report.md", '`app/Orders/CreateOrderHandler.php:9` "final class"', '`app/Orders/CreateOrderHandler.php:1-21` "final class"')
        self.assertProblem("app/Orders/CreateOrderHandler.php:1-21", "20 lines")

    def test_an_overlay_range_over_20_lines_fails(self):
        self.edit(".ai/kanon.yml", "CLAUDE.md:12", "CLAUDE.md:1-21")
        self.assertProblem("CLAUDE.md:1-21", "20 lines")

    def test_a_table_without_its_separator_row_fails_and_checks_row_1(self):
        bad = '| Billing is legacy | `app/Legacy/OldBilling.php:2` "anything" | pattern in code | none | project-only |\n'
        self.edit("standards-report.md", "|---|---|---|---|---|\n", bad)
        text = self.problems()
        self.assertIn("separator", text)
        self.assertIn("ignored", text)

    def test_a_second_conventions_heading_fails(self):
        self.edit("standards-report.md", "## Silent on", "## Conventions\n\n| Convention | Evidence | Source | Kanon rule | Effect |\n|---|---|---|---|---|\n\n## Silent on")
        self.assertProblem("Conventions", "more than one")

    def test_a_second_silent_on_heading_fails(self):
        self.edit("standards-report.md", "- http-api\n", "- http-api\n\n## Silent on\n\n- authorization\n")
        self.assertProblem("Silent on", "more than one")

    def test_a_separator_with_alignment_colons_passes(self):
        self.edit("standards-report.md", "|---|---|---|---|---|\n", "| :--- | --- | :---: | --- | ---: |\n")
        self.assertEqual(self.check()[0], 0)


class Citations(TempDirs):
    def setUp(self):
        self.repo, self.info = self.client()
        self.sha = self.info["read_at"]

    def cite(self, **item):
        item.setdefault("kind", "file")
        item.setdefault("quote", None)
        item.setdefault("end", None)
        ignored = {"app/Legacy/OldBilling.php"}
        listed = co().inventory.listed_paths(co().inventory.listing(self.repo, self.sha, ignored))
        return co().check_citation(self.repo, self.sha, item, ignored, listed)

    def test_a_line_with_its_quote_passes(self):
        self.assertIsNone(self.cite(path="CLAUDE.md", start=7, quote="Test methods use the"))

    def test_a_range_passes_and_a_reversed_range_fails(self):
        self.assertIsNone(self.cite(path="CLAUDE.md", start=7, end=8))
        self.assertIn("range", self.cite(path="CLAUDE.md", start=8, end=7))

    def test_a_range_of_20_lines_is_allowed_and_21_is_not(self):
        self.assertNotIn("20 lines", self.cite(path="CLAUDE.md", start=1, end=20))
        self.assertIn("20 lines", self.cite(path="CLAUDE.md", start=1, end=21))

    def test_past_the_end_fails(self):
        self.assertIn("past the end", self.cite(path="CLAUDE.md", start=99))

    def test_a_quote_not_on_the_line_fails(self):
        self.assertIn("quote", self.cite(path="CLAUDE.md", start=7, quote="Use Laravel facades"))

    def test_a_path_in_ignored_fails(self):
        self.assertIn("ignored", self.cite(path="app/Legacy/OldBilling.php", start=3, quote="secret pricing"))

    def test_a_parent_path_and_an_absolute_path_fail(self):
        self.assertIn("repo-relative", self.cite(path="../x", start=1))
        self.assertIn("repo-relative", self.cite(path="/etc/hosts", start=1))

    def test_a_blank_line_fails(self):
        self.assertIn("blank", self.cite(path="CLAUDE.md", start=11))

    def test_a_file_absent_at_read_at_fails(self):
        put(self.repo, "later.php", "<?php\n")
        self.assertIn("not a path the inventory lists", self.cite(path="later.php", start=1))
        self.assertIn("not a path the inventory lists", self.cite(path="nope.php", start=1))

    def test_a_folder_fails(self):
        self.assertIn("not a path the inventory lists", self.cite(path="app", start=1))

    def test_the_file_is_read_at_the_commit_not_the_working_tree(self):
        put(self.repo, "CLAUDE.md", "changed\n")
        self.assertIsNone(self.cite(path="CLAUDE.md", start=7, quote="Test methods use the"))

    def test_a_commit_in_history_passes_with_a_subject_quote(self):
        item = {"kind": "commit", "sha": self.info["commit_2"], "quote": "feat(orders)"}
        self.assertIsNone(co().check_citation(self.repo, self.sha, item, set(), set()))

    def test_an_unknown_commit_fails(self):
        item = {"kind": "commit", "sha": "deadbeef", "quote": "x"}
        self.assertIn("commit", co().check_citation(self.repo, self.sha, item, set(), set()))

    def test_a_commit_not_reachable_from_read_at_fails(self):
        tree = git(self.repo, "rev-parse", "HEAD^{tree}")
        later = git(self.repo, "commit-tree", tree, "-p", "HEAD", "-m", "feat: later")
        item = {"kind": "commit", "sha": later[:10], "quote": "later"}
        self.assertIn("reachable", co().check_citation(self.repo, self.sha, item, set(), set()))

    def test_a_commit_quote_not_in_the_subject_fails(self):
        item = {"kind": "commit", "sha": self.info["commit_2"], "quote": "fix(orders)"}
        self.assertIn("subject", co().check_citation(self.repo, self.sha, item, set(), set()))

    def test_a_known_branch_passes_and_an_unknown_one_fails(self):
        known = {"kind": "branch", "name": "feature/ORD-12-cancel-refund"}
        self.assertIsNone(co().check_citation(self.repo, self.sha, known, set(), set()))
        self.assertIn("branch", co().check_citation(self.repo, self.sha, {"kind": "branch", "name": "nope"}, set(), set()))


class ReportCitations(Golden):
    def test_a_row_with_no_citation_fails(self):
        self.edit("standards-report.md", '| `composer.json:7` "php-cs-fixer fix --dry-run --diff" |', "|  |")
        self.assertProblem("composer lint", "citation")

    def test_a_file_citation_without_a_quote_fails(self):
        self.edit("standards-report.md", '`composer.json:7` "php-cs-fixer fix --dry-run --diff"', "`composer.json:7`")
        self.assertProblem("composer.json:7", "quote")

    def test_a_wrong_quote_is_named_with_its_row(self):
        self.edit("standards-report.md", '"DB::transaction"', '"DB::nothing"')
        self.assertProblem("Facades are used", "quote")

    def test_a_citation_into_an_ignored_path_fails(self):
        self.edit("standards-report.md", '`app/Orders/CreateOrderHandler.php:13` "DB::transaction"', '`app/Legacy/OldBilling.php:3` "secret pricing"')
        self.assertProblem("ignored")

    def test_an_unknown_branch_fails(self):
        self.edit("standards-report.md", "branch:feature/ORD-12-cancel-refund", "branch:feature/nope")
        self.assertProblem("branch")

    def test_a_read_at_that_is_not_a_commit_fails(self):
        self.edit("standards-report.md", "Read at: " + self.info["read_at"], "Read at: " + "0" * 40)
        self.assertProblem("Read at")


class ReadAtAndIgnoredPaths(Golden):
    def test_a_read_at_that_differs_from_the_inventorys_stops(self):
        tree = git(self.repo, "rev-parse", "HEAD^{tree}")
        other = git(self.repo, "commit-tree", tree, "-p", "HEAD", "-m", "feat: other")
        self.edit("standards-report.md", "Read at: " + self.info["read_at"], "Read at: " + other)
        self.assertProblem("inventory.json", "Read at")

    def test_a_missing_inventory_json_is_a_problem(self):
        os.remove(os.path.join(self.work, "inventory.json"))
        self.assertProblem("inventory.json")

    def test_a_citation_into_a_path_at_read_at_but_not_in_the_index_is_ignored(self):
        git(self.repo, "rm", "-q", "--cached", "app/Legacy/OldBilling.php")
        self.edit(
            "standards-report.md",
            '`app/Orders/CreateOrderHandler.php:13` "DB::transaction"',
            '`app/Legacy/OldBilling.php:3` "secret pricing"',
        )
        self.assertProblem("ignored")

    def test_a_branch_that_is_not_in_the_inventory_list_fails(self):
        git(self.repo, "branch", "feature/later")
        self.edit("standards-report.md", "branch:feature/ORD-12-cancel-refund", "branch:feature/later")
        self.assertProblem("inventory.json", "feature/later")

    def test_a_policy_json_edited_to_drop_the_warnings_still_ignores(self):
        policy = json.loads(read(self.work, "policy.json"))
        policy["warnings"] = [w for w in policy["warnings"] if w.get("signal") != "ignore-file"]
        put(self.work, "policy.json", json.dumps(policy))
        self.edit(
            "standards-report.md",
            '`app/Orders/CreateOrderHandler.php:13` "DB::transaction"',
            '`app/Legacy/OldBilling.php:3` "secret pricing"',
        )
        self.assertProblem("app/Legacy/OldBilling.php:3", "ignored")

    def test_an_uncommitted_ignore_line_is_a_problem(self):
        put(self.repo, ".aiignore", read(self.repo, ".aiignore") + "app/Orders/\n")
        self.assertProblem(".aiignore", "differs")

    def test_a_citation_outside_the_listed_paths_fails_even_when_inventory_json_lists_it(self):
        listing = json.loads(read(self.work, "inventory.json"))
        listing["sources"]["docs"].append(".aiignore")
        put(self.work, "inventory.json", json.dumps(listing))
        self.edit("standards-report.md", '`composer.json:7` "php-cs-fixer fix --dry-run --diff"', '`.aiignore:2` "app/Legacy/"')
        self.assertProblem(".aiignore:2", "not a path the inventory lists")

    def test_overlay_evidence_outside_the_listed_paths_fails(self):
        self.edit("standards-report.md", '`CLAUDE.md:12` "Use Laravel facades"', '`.aiignore:2` "app/Legacy/"')
        self.edit(".ai/kanon.yml", "CLAUDE.md:12", ".aiignore:2")
        self.assertProblem("overlay[1]", ".aiignore:2", "not a path the inventory lists")

    def test_a_fourth_sibling_of_a_kind_is_not_listed(self):
        for name in ("A", "B", "C"):
            put(self.repo, f"app/Orders/{name}Handler.php", f"<?php\nclass {name}Handler {{}}\n")
            git(self.repo, "add", "-A")
            git(self.repo, "commit", "-q", "-m", f"add {name}")
        listed = co().inventory.listed_paths(co().inventory.listing(self.repo, git(self.repo, "rev-parse", "HEAD"), set()))
        self.assertIn("app/Orders/CHandler.php", listed)
        self.assertNotIn("app/Orders/CreateOrderHandler.php", listed)

    def test_a_missing_blob_of_a_cited_file_is_named(self):
        oid = git(self.repo, "rev-parse", "HEAD:composer.json")
        os.remove(os.path.join(self.repo, ".git", "objects", oid[:2], oid[2:]))
        self.assertProblem("composer.json:7", "object store")

    def test_a_folder_inside_the_repo_is_a_problem(self):
        code, result = run_json("check-overlay.py", "--work", self.work, "--repo", os.path.join(self.repo, "app"), "--kanon-root", REPO_ROOT)
        self.assertEqual(code, 1)
        self.assertIn("top level", json.dumps(result["problems"]))

    def test_ignored_by_matches_the_tree_of_a_commit_not_the_index(self):
        git(self.repo, "rm", "-q", "--cached", "app/Legacy/OldBilling.php")
        inventory = load_script("inventory.py")
        self.assertEqual(inventory.ignored_by(self.repo, b"app/Legacy/\n", self.info["read_at"]), {"app/Legacy/OldBilling.php"})


class ReportAndOverlayAgree(Golden):
    def test_a_row_with_no_entry_fails(self):
        self.edit(".ai/kanon.yml", ORCH_011, "")
        self.assertProblem("ORCH-011", "no overlay entry")

    def test_an_entry_with_no_row_fails(self):
        text = read(self.work, "standards-report.md")
        kept = [line for line in text.splitlines(True) if not line.startswith("| Every PHP file opens")]
        put(self.work, "standards-report.md", "".join(kept))
        self.assertProblem("ORCH-011", "no row")

    def test_a_row_whose_effect_differs_from_its_entry_fails(self):
        self.edit("standards-report.md", "| configured | ORCH-011 | adopt |", "| configured | ORCH-011 | off |")
        self.assertProblem("ORCH-011", "effect")

    def test_project_only_with_a_rule_fails_and_adopt_with_none_fails(self):
        self.edit("standards-report.md", "| configured | none | project-only |\n| `composer", "| configured | ORCH-011 | project-only |\n| `composer")
        self.assertProblem("project-only")


class SilentOn(Golden):
    def test_a_family_missing_from_the_list_fails(self):
        self.edit("standards-report.md", "- http-api\n", "")
        self.assertProblem("Silent on", "http-api")

    def test_a_family_that_has_an_entry_fails(self):
        self.edit("standards-report.md", "- http-api\n", "- http-api\n- orchestration-di\n")
        self.assertProblem("Silent on", "orchestration-di")

    def test_symfony_listed_for_laravel_fails(self):
        self.edit("standards-report.md", "- http-api\n", "- http-api\n- symfony-di\n")
        self.assertProblem("Silent on", "symfony-di")

    def test_an_entry_outside_the_reports_framework_fails(self):
        self.edit("standards-report.md", "Framework: laravel", "Framework: symfony")
        self.assertProblem("overlay[0]", "ORCH-011", "not a symfony family")

    def test_the_symfony_set_is_the_12_topic_families_php_core_and_reliability(self):
        module = co()
        kanon = module.load_kanon(REPO_ROOT)
        silent = module.silent_set(kanon, "symfony", set())
        self.assertEqual(silent, set(module.SYMFONY_FAMILIES))
        self.assertEqual(len({name for name in silent if name.startswith("symfony-")}), 12)
        self.assertTrue({"php-core", "reliability"} <= silent)
        self.assertFalse({name for name in module.silent_set(kanon, "laravel", set()) if name.startswith("symfony")})
        self.assertEqual(len(module.silent_set(kanon, "laravel", set())), 13)


class CheckPolicyReadsTheOverlay(TempDirs):
    def test_check_policy_reads_the_golden_overlays_mode(self):
        text = read(fs.EXPECTED, ".ai/kanon.yml")
        repo = self.tmp()
        git(repo, "init", "-q", "-b", "main")
        put(repo, "README.md", "hello\n")
        put(repo, ".ai/kanon.yml", text)
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "init")
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
        mode, path, blocking, ai_policy = cp().client_record({}, "acme/shop", repo)
        self.assertEqual(mode, "project-first")
        self.assertEqual(ai_policy, "required")
        self.assertIsNone(path)
        self.assertEqual([b["field"] for b in blocking], ["record"])
        self.assertEqual(co().parse_kanon_yml(text)["mode"], mode)


class KanonRoot(Golden):
    def installed_layout(self):
        root = self.tmp()
        for rel in ("kanon/catalog", "kanon/laravel-kanon/references", "kanon/symfony-kanon/references", "kanon/php-kanon/references", "kanon/nextjs-kanon/references"):
            shutil.copytree(os.path.join(REPO_ROOT, rel), os.path.join(root, rel))
        return root

    def test_a_copy_laid_out_as_the_installed_skill_folder_resolves(self):
        root = self.installed_layout()
        code, result = run_json("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", root)
        self.assertEqual((code, result["result"]), (0, "ok"))

    def test_a_root_inside_the_work_folder_or_the_repo_is_refused(self):
        for parent in (self.work, self.repo):
            with self.subTest(parent=parent):
                root = os.path.join(parent, "kanon-copy")
                shutil.rmtree(root, ignore_errors=True)
                shutil.copytree(self.installed_layout(), root)
                code, out, err = run_script("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", root)
                self.assertEqual(code, 2, out)
                self.assertIn("inside", err)
                shutil.rmtree(root)

    def test_a_default_root_inside_the_repo_is_refused(self):
        client = self.tmp()
        skill = fs.skill_copy_in(client)
        done = subprocess.run(
            [sys.executable, os.path.join(skill, "scripts", "check-overlay.py"), "--work", self.work, "--repo", client],
            env=fs.GIT_ENV, capture_output=True, text=True,
        )
        self.assertEqual(done.returncode, 2, done.stdout)
        self.assertIn("inside", done.stderr)
        self.assertIn("--repo", done.stderr)

    def test_a_symlink_to_a_root_inside_the_work_folder_is_refused(self):
        root = os.path.join(self.work, "kanon-copy")
        shutil.copytree(self.installed_layout(), root)
        link = os.path.join(self.tmp(), "root")
        os.symlink(root, link)
        code, out, err = run_script("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", link)
        self.assertEqual(code, 2, out)

    def test_a_root_without_families_json_exits_2(self):
        code, out, err = run_script("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", self.tmp())
        self.assertEqual(code, 2)
        self.assertIn("families.json", err)

    def test_the_default_root_is_the_skill_folder_then_the_repo_root(self):
        module = co()
        skill = self.tmp()
        self.assertIsNone(module.default_kanon_root(skill))
        shutil.copytree(os.path.join(self.installed_layout(), "kanon"), os.path.join(skill, "kanon"))
        self.assertEqual(module.default_kanon_root(skill), skill)
        self.assertEqual(module.default_kanon_root(fs.SKILL), REPO_ROOT)

    def test_without_a_root_flag_the_repo_layout_resolves(self):
        code, result = run_json("check-overlay.py", "--work", self.work, "--repo", self.repo)
        self.assertEqual((code, result["result"]), (0, "ok"))


class Usage(Golden):
    def test_a_missing_policy_json_is_a_problem(self):
        os.remove(os.path.join(self.work, "policy.json"))
        self.assertProblem("policy.json")

    def test_a_missing_overlay_is_a_problem(self):
        os.remove(os.path.join(self.work, ".ai/kanon.yml"))
        self.assertProblem(".ai/kanon.yml")

    def test_a_repo_that_is_not_a_folder_exits_2(self):
        code, out, err = run_script("check-overlay.py", "--work", self.work, "--repo", "/no/such/dir", "--kanon-root", REPO_ROOT)
        self.assertEqual(code, 2)
        self.assertIn("--repo", err)

    def test_the_check_runs_no_command_that_writes_in_the_repo(self):
        before = fs.snapshot(self.repo)
        self.assertEqual(self.check()[0], 0)
        self.assertEqual(fs.snapshot(self.repo), before)


NEXTJS_CORE = {"structure", "data-and-rendering", "types-and-tests", "ui-a11y-seo", "design-principles", "access-and-security", "tooling"}


class NextjsGolden(TempDirs):
    """The Next.js fixture project, which matches the axios and plausible add-ons and no other."""

    def setUp(self):
        self.repo, self.info = self.nextjs_client()
        self.work = self.nextjs_work_for(self.repo, self.info)

    def check(self, work=None):
        return run_json("check-overlay.py", "--work", work or self.work, "--repo", self.repo, "--kanon-root", REPO_ROOT)

    def edit(self, rel, old, new):
        text = read(self.work, rel)
        self.assertIn(old, text, f"{rel} has no {old!r}")
        put(self.work, rel, text.replace(old, new, 1))

    def problems(self):
        code, result = self.check()
        self.assertEqual((code, result["result"]), (1, "invalid"), result)
        return json.dumps(result["problems"])


class NextjsOverlayAndReport(NextjsGolden):
    def test_the_golden_overlay_and_report_pass(self):
        code, result = self.check()
        self.assertEqual((code, result), (0, {"result": "ok", "problems": []}))

    def test_a_tsx_citation_needs_the_repo_to_be_a_nextjs_project(self):
        with open(os.path.join(fs.NEXTJS_CLIENT, "package.json"), encoding="utf-8") as handle:
            package = handle.read().replace('"next": "15.0.0"', '"nanoid": "5.0.0"')
        self.assertNotIn('"next"', package)
        repo, info = self.nextjs_client({"package.json": package})
        work = self.nextjs_work_for(repo, info)
        code, result = run_json("check-overlay.py", "--work", work, "--repo", repo, "--kanon-root", REPO_ROOT)
        self.assertEqual((code, result["result"]), (1, "invalid"), result)
        self.assertIn("src/features/orders/components/order-list.tsx:1: not a path the inventory lists at Read at", json.dumps(result["problems"]))

    def test_an_overlay_naming_a_nextjs_id_is_accepted(self):
        self.assertIn("id: DATA-065", read(self.work, ".ai/kanon.yml"))
        code, result = self.check()
        self.assertEqual(result["result"], "ok", result)

    def test_an_id_in_no_catalog_file_is_rejected(self):
        self.edit(".ai/kanon.yml", "id: DATA-065", "id: DATA-999")
        self.assertIn("no such ID in kanon/catalog", self.problems())

    def test_the_report_may_say_nextjs_and_nothing_else_unknown(self):
        self.edit("standards-report.md", "Framework: nextjs", "Framework: rails")
        self.assertIn("Framework: nextjs", self.problems())

    def test_a_laravel_id_is_not_a_nextjs_rule(self):
        self.edit(".ai/kanon.yml", "id: DATA-065", "id: ORCH-008")
        self.assertIn("orchestration-di is not a nextjs family", self.problems())

    def test_silent_on_lists_the_core_families_and_the_add_ons_that_apply(self):
        report, problems = co().parse_report(read(self.work, "standards-report.md"))
        self.assertEqual(problems, [])
        self.assertEqual(set(report["silent"]), {"tooling", "ui-a11y-seo", "design-principles", "access-and-security", "plausible"})
        self.assertNotIn("sentry", report["silent"])

    def test_silent_on_may_not_list_an_add_on_whose_detection_does_not_match(self):
        self.edit("standards-report.md", "- plausible\n", "- plausible\n- sentry\n")
        problem = self.problems()
        self.assertIn("must not list", problem)
        self.assertIn("sentry", problem)

    def test_silent_on_must_list_an_add_on_that_applies(self):
        self.edit("standards-report.md", "- plausible\n", "")
        self.assertIn("missing: plausible", self.problems())

    def test_an_overlay_entry_for_an_add_on_that_does_not_match_is_rejected(self):
        text = read(self.work, ".ai/kanon.yml") + "  - id: SENTRY-001\n    effect: adopt\n    evidence:\n      - tsconfig.json:3\n"
        put(self.work, ".ai/kanon.yml", text)
        self.edit("standards-report.md", "| `pnpm lint`", "| `tsconfig.json` is read for Sentry | `tsconfig.json:3` \"strict\" | configured | SENTRY-001 | adopt |\n| `pnpm lint`")
        problem = self.problems()
        self.assertIn("SENTRY-001", problem)
        self.assertIn("detection does not match", problem)

    def test_an_add_on_the_project_has_counts_once_its_detection_matches(self):
        with open(os.path.join(fs.NEXTJS_CLIENT, "package.json"), encoding="utf-8") as handle:
            package = handle.read().replace('"typescript": "5.6.0"', '"typescript": "5.6.0",\n    "@sentry/nextjs": "9.0.0"')
        repo, info = self.nextjs_client({"package.json": package})
        work = self.nextjs_work_for(repo, info)
        self.assertEqual(co().nextjs_applicable(repo, info["read_at"]), {"axios", "sentry", "plausible"})
        code, result = run_json("check-overlay.py", "--work", work, "--repo", repo, "--kanon-root", REPO_ROOT)
        self.assertEqual(code, 1, result)
        self.assertIn("missing: sentry", json.dumps(result["problems"]))
        text = read(work, "standards-report.md")
        put(work, "standards-report.md", text.replace("- plausible\n", "- plausible\n- sentry\n"))
        code, result = run_json("check-overlay.py", "--work", work, "--repo", repo, "--kanon-root", REPO_ROOT)
        self.assertEqual((code, result), (0, {"result": "ok", "problems": []}))

    def test_the_other_frameworks_family_sets_do_not_change(self):
        kanon = co().load_kanon(REPO_ROOT)
        self.assertEqual(len(co().framework_families(kanon, "laravel")), 13)
        self.assertEqual(co().framework_families(kanon, "symfony"), set(co().SYMFONY_FAMILIES))
        self.assertEqual(len(co().framework_families(kanon, "nextjs")), 18)
        self.assertEqual(co().framework_families(kanon, "nextjs", set()), NEXTJS_CORE)


class NextjsDetection(TempDirs):
    def applicable(self, files):
        repo, info = self.nextjs_client(files)
        return co().nextjs_applicable(repo, info["read_at"])

    def package(self, **sections):
        return json.dumps({key: {name: "1.0.0" for name in names} for key, names in sections.items()})

    def test_the_fixture_matches_axios_and_plausible_only(self):
        self.assertEqual(self.applicable({}), {"axios", "plausible"})

    def test_each_dependency_detection(self):
        cases = {
            "untrusted-content": ["react-markdown", "rehype-sanitize", "dompurify", "isomorphic-dompurify", "sanitize-html"],
            "syntax-highlighting": ["react-syntax-highlighter"],
            "sentry": ["@sentry/nextjs"],
            "heroicons": ["@heroicons/react"],
            "axios": ["axios"],
            "cmdk": ["cmdk"],
            "mutation-testing": ["@stryker-mutator/core"],
            "cloudflare": ["@opennextjs/cloudflare"],
            "radix": ["@radix-ui/react-dialog", "@radix-ui/themes"],
        }
        for family, names in cases.items():
            for name in names:
                with self.subTest(family=family, package=name):
                    found = self.applicable({"package.json": self.package(devDependencies=[name])})
                    self.assertEqual(found, {family, "plausible"})

    def test_dependencies_dev_dependencies_and_optional_dependencies_count_and_peer_dependencies_do_not(self):
        for section, expected in (("dependencies", True), ("devDependencies", True), ("optionalDependencies", True), ("peerDependencies", False)):
            with self.subTest(section=section):
                found = self.applicable({"package.json": json.dumps({section: {"cmdk": "1.0.0"}})})
                self.assertEqual("cmdk" in found, expected)

    def test_a_similar_package_name_does_not_match(self):
        found = self.applicable({"package.json": self.package(dependencies=["axios-mock-adapter", "@sentry/node", "radix-ui", "@heroicons/vue"])})
        self.assertEqual(found, {"plausible"})

    def test_wrangler_jsonc_at_the_root_applies_the_cloudflare_overlay(self):
        self.assertIn("cloudflare", self.applicable({"wrangler.jsonc": "{}\n"}))
        self.assertNotIn("cloudflare", self.applicable({"apps/web/wrangler.jsonc": "{}\n"}))

    def test_the_script_origin_detections_read_src_and_app_only(self):
        turnstile = "const s = 'https://challenges.cloudflare.com/turnstile/v0/api.js';\n"
        self.assertIn("turnstile", self.applicable({"app/layout.tsx": turnstile}))
        self.assertIn("turnstile", self.applicable({"src/components/captcha.tsx": turnstile}))
        self.assertNotIn("turnstile", self.applicable({"docs/captcha.md": turnstile, "lib/captcha.ts": turnstile}))
        self.assertNotIn("plausible", self.applicable({"src/app/layout.tsx": None}))

    def test_a_repo_without_a_package_json_matches_no_dependency_add_on(self):
        self.assertEqual(self.applicable({"package.json": None}), {"plausible"})

    def test_a_package_json_that_is_not_json_raises(self):
        repo, info = self.nextjs_client({"package.json": "{not json"})
        with self.assertRaises(ValueError) as caught:
            co().nextjs_applicable(repo, info["read_at"])
        self.assertIn("package.json", str(caught.exception))

    def test_detection_reads_the_commit_and_not_the_working_tree(self):
        repo, info = self.nextjs_client()
        put(repo, "package.json", self.package(dependencies=["@sentry/nextjs"]))
        self.assertEqual(co().nextjs_applicable(repo, info["read_at"]), {"axios", "plausible"})


if __name__ == "__main__":
    unittest.main()


class PhpGolden(TempDirs):
    """The plain-PHP fixture project: a library with no framework."""

    def setUp(self):
        self.repo, self.info = self.php_client()
        self.work = self.php_work_for(self.repo, self.info)

    def check(self):
        return run_json("check-overlay.py", "--work", self.work, "--repo", self.repo, "--kanon-root", REPO_ROOT)

    def edit(self, rel, old, new):
        text = read(self.work, rel)
        self.assertIn(old, text, f"{rel} has no {old!r}")
        put(self.work, rel, text.replace(old, new, 1))

    def problems(self):
        code, result = self.check()
        self.assertEqual((code, result["result"]), (1, "invalid"), result)
        return json.dumps(result["problems"])


class PhpOverlayAndReport(PhpGolden):
    def test_the_golden_overlay_and_report_pass(self):
        code, result = self.check()
        self.assertEqual((code, result), (0, {"result": "ok", "problems": []}))

    def test_silent_on_lists_php_core_and_reliability_when_the_overlay_touches_neither(self):
        report, problems = co().parse_report(read(self.work, "standards-report.md"))
        self.assertEqual(problems, [])
        self.assertEqual(report["framework"], "php")
        self.assertEqual(set(report["silent"]), {"php-core", "reliability"})
        self.edit("standards-report.md", "- reliability\n", "")
        self.assertIn("reliability", self.problems())

    def test_silent_on_may_not_list_a_family_of_another_framework(self):
        self.edit("standards-report.md", "- reliability\n", "- reliability\n- http-api\n")
        self.assertIn("http-api", self.problems())

    def test_an_overlay_naming_a_laravel_only_rule_is_refused(self):
        self.edit(".ai/kanon.yml", "ai_policy: required\n", "ai_policy: required\noverlay:\n  - id: ORCH-011\n    effect: adopt\n    evidence:\n      - .php-cs-fixer.dist.php:8\n")
        self.assertIn("orchestration-di is not a php family", self.problems())

    def test_another_framework_value_is_still_refused(self):
        self.edit("standards-report.md", "Framework: php", "Framework: rails")
        self.assertIn("`Framework: php` or `Framework: nextjs", self.problems())

    def test_the_php_family_set_is_php_core_and_reliability(self):
        kanon = co().load_kanon(REPO_ROOT)
        self.assertEqual(co().framework_families(kanon, "php"), {"php-core", "reliability"})
        self.assertEqual(co().silent_set(kanon, "php", set()), {"php-core", "reliability"})

    @unittest.skipUnless(shutil.which("node"), "node is not on PATH")
    def test_php_families_match_findings_framework_families(self):
        findings = os.path.join(REPO_ROOT, "kanon", "kanon-pr-audit", "scripts", "findings.mjs")
        script = f"import {{ FRAMEWORK_FAMILIES }} from {json.dumps('file://' + findings)}; console.log(JSON.stringify(FRAMEWORK_FAMILIES.php));"
        done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(set(co().PHP_FAMILIES), set(json.loads(done.stdout)) - {"core"})
