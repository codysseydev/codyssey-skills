import json
import os
import re
import shutil
import subprocess
import sys
import unittest

import fixture_support as fs
from fixture_support import REPO_ROOT, TempDirs, load_script, put, run_script

CATALOG = os.path.join(REPO_ROOT, "kanon", "catalog")


# The same 18 families as FRAMEWORK_FAMILIES.nextjs in kanon-pr-audit/scripts/findings.mjs.
FRAMEWORK_FAMILIES_NEXTJS = {
    "structure", "data-and-rendering", "types-and-tests", "ui-a11y-seo", "design-principles", "access-and-security", "tooling",
    "axios", "cmdk", "heroicons", "mutation-testing", "plausible", "radix", "sentry", "syntax-highlighting", "turnstile",
    "untrusted-content", "cloudflare",
}


def rules_of(out):
    """[(family, id, keyword, text)] from the digest's output."""
    family, rules = None, []
    for line in out.splitlines():
        if line.startswith("# "):
            family = line[2:].split()[0]
            continue
        parts = line.split("\t")
        assert len(parts) == 3, line
        rules.append((family, *parts))
    return rules


def catalog_entries(family):
    with open(os.path.join(CATALOG, family + ".json"), encoding="utf-8") as handle:
        data = json.load(handle)
    return [e for section in data["sections"] for e in section["entries"] if "id" in e]


class RealCatalog(TempDirs):
    def digest(self, framework):
        code, out, err = run_script("catalog-digest.py", "--framework", framework, "--kanon-root", REPO_ROOT, "--work", self.tmp(), "--repo", self.tmp())
        self.assertEqual((code, err), (0, ""), out)
        return rules_of(out)

    def check_framework(self, framework):
        overlay = load_script("check-overlay.py")
        kanon = overlay.load_kanon(REPO_ROOT)
        families = overlay.framework_families(kanon, framework)
        rules = self.digest(framework)
        expected = [e["id"] for family in sorted(families) for e in catalog_entries(family)]
        self.assertEqual(sorted(rule[1] for rule in rules), sorted(expected))
        self.assertEqual({rule[0] for rule in rules}, families)
        by_id = {e["id"]: e for family in families for e in catalog_entries(family)}
        for _, rule_id, keyword, text in rules:
            self.assertEqual(keyword, by_id[rule_id]["keyword"])
            self.assertTrue(text.strip(), rule_id)
            self.assertNotIn("\n", text)
            plain = re.sub(r"\s+", " ", by_id[rule_id]["rule"]).strip()
            self.assertTrue(plain.startswith(text), (rule_id, text))

    def test_laravel_lists_every_family_but_the_symfony_ones(self):
        self.check_framework("laravel")

    def test_symfony_lists_its_topic_families_php_core_and_reliability(self):
        self.check_framework("symfony")
        self.assertEqual({rule[0] for rule in self.digest("symfony")}, set(load_script("check-overlay.py").SYMFONY_FAMILIES))

    def test_php_lists_php_core_and_reliability_only(self):
        self.check_framework("php")
        self.assertEqual({rule[0] for rule in self.digest("php")}, {"php-core", "reliability"})

    def test_a_nextjs_family_row_changes_no_framework_family_set(self):
        overlay = load_script("check-overlay.py")
        kanon = overlay.load_kanon(REPO_ROOT)
        self.assertIn("tooling", {row["family"] for row in kanon["families"]})
        without = dict(kanon, families=[row for row in kanon["families"] if row["family"] != "tooling"])
        for framework in ("laravel", "symfony"):
            with_row = overlay.framework_families(kanon, framework)
            self.assertEqual(with_row, overlay.framework_families(without, framework), framework)
            self.assertNotIn("tooling", with_row)
        self.assertEqual(len(overlay.framework_families(kanon, "laravel")), 13)
        self.assertEqual(overlay.framework_families(kanon, "symfony"), set(overlay.SYMFONY_FAMILIES))
        for framework in ("laravel", "symfony"):
            self.assertNotIn("tooling", {rule[0] for rule in self.digest(framework)})

    def test_the_digest_is_a_fraction_of_the_reference_files(self):
        size = sum(len(f"{a}\t{b}\t{c}") for _, a, b, c in self.digest("laravel"))
        references = sum(os.path.getsize(os.path.join(CATALOG, name)) for name in os.listdir(CATALOG))
        self.assertLess(size * 4, references)

    def test_an_unknown_framework_is_a_usage_error(self):
        code, out, err = run_script("catalog-digest.py", "--framework", "rails", "--kanon-root", REPO_ROOT, "--work", self.tmp(), "--repo", self.tmp())
        self.assertEqual(code, 2)


class OtherShapes(TempDirs):
    """A catalog root with the two non-family files, a note entry and a family with no file."""

    def root(self):
        root = self.tmp()
        families = [
            {"family": "orchestration-di", "prefix": "ORCH", "reference": "x.md"},
            {"family": "symfony-di", "prefix": "SYM", "reference": "y.md"},
            {"family": "php-core", "prefix": "PHP", "reference": "z.md"},
            {"family": "reliability", "prefix": "REL", "reference": "w.md"},
        ]
        put(root, "kanon/catalog/families.json", json.dumps(families))
        put(root, "kanon/catalog/schema.json", json.dumps({"type": "object", "properties": {}}))
        entry = {"scope": "laravel", "status": "active"}
        orch = {"family": "orchestration-di", "title": "t", "intro": [], "sections": [
            {"heading": "h", "intro": [], "list": "bullet", "entries": [
                {"note": "a note without an id"},
                {**entry, "id": "ORCH-001", "family": "orchestration-di", "keyword": "MUST",
                 "rule": "Handlers **MUST** be final.\nThis second line is not part of the digest."},
                {**entry, "id": "ORCH-002", "family": "orchestration-di", "keyword": "SHOULD NOT",
                 "rule": "Use e.g. a facade rarely; this is one sentence. Another sentence follows."},
            ]},
        ]}
        sym = {"family": "symfony-di", "title": "t", "intro": [], "sections": [
            {"heading": "h", "intro": [], "list": "bullet", "entries": [
                {**entry, "id": "SYM-001", "family": "symfony-di", "scope": "symfony", "keyword": "MAY", "rule": "No terminal punctuation here"},
            ]},
        ]}
        put(root, "kanon/catalog/orchestration-di.json", json.dumps(orch))
        put(root, "kanon/catalog/symfony-di.json", json.dumps(sym))
        return root

    def run_digest(self, framework):
        code, out, err = run_script("catalog-digest.py", "--framework", framework, "--kanon-root", self.root(), "--work", self.tmp(), "--repo", self.tmp())
        self.assertEqual((code, err), (0, ""), out)
        return rules_of(out)

    def test_notes_files_without_an_entry_list_and_missing_family_files_are_skipped(self):
        rules = self.run_digest("laravel")
        self.assertEqual([rule[1] for rule in rules], ["ORCH-001", "ORCH-002"])

    def test_the_text_is_the_first_sentence_of_the_first_line(self):
        rules = {rule[1]: rule for rule in self.run_digest("laravel")}
        self.assertEqual(rules["ORCH-001"][2:], ("MUST", "Handlers **MUST** be final."))
        self.assertEqual(rules["ORCH-002"][2:], ("SHOULD NOT", "Use e.g. a facade rarely; this is one sentence."))

    def test_a_rule_without_terminal_punctuation_is_kept_whole(self):
        rules = {rule[1]: rule for rule in self.run_digest("symfony")}
        self.assertEqual(rules["SYM-001"][2:], ("MAY", "No terminal punctuation here"))
        self.assertEqual({rule[0] for rule in self.run_digest("symfony")}, {"symfony-di"})

    def test_a_root_without_families_json_exits_2(self):
        code, out, err = run_script("catalog-digest.py", "--framework", "laravel", "--kanon-root", self.tmp(), "--work", self.tmp(), "--repo", self.tmp())
        self.assertEqual(code, 2)
        self.assertIn("families.json", err)

    def test_a_family_file_that_is_not_json_exits_1_and_names_it(self):
        root = self.root()
        put(root, "kanon/catalog/symfony-di.json", "{not json")
        code, out, err = run_script("catalog-digest.py", "--framework", "symfony", "--kanon-root", root, "--work", self.tmp(), "--repo", self.tmp())
        self.assertEqual(code, 1)
        self.assertIn("symfony-di.json", err)

    def test_a_root_inside_the_work_folder_or_the_repo_is_refused(self):
        for flag in ("--work", "--repo"):
            with self.subTest(flag=flag):
                outer = self.tmp()
                inner = os.path.join(outer, "kanon-copy")
                shutil.copytree(self.root(), inner)
                other = self.tmp()
                args = {"--work": other, "--repo": other, flag: outer}
                code, out, err = run_script(
                    "catalog-digest.py", "--framework", "laravel", "--kanon-root", inner, "--work", args["--work"], "--repo", args["--repo"],
                )
                self.assertEqual((code, out), (2, ""))
                self.assertIn("inside", err)
                self.assertIn(flag, err)

    def test_a_default_root_inside_the_repo_is_refused(self):
        client = self.tmp()
        skill = fs.skill_copy_in(client)
        done = subprocess.run(
            [sys.executable, os.path.join(skill, "scripts", "catalog-digest.py"), "--framework", "laravel", "--work", self.tmp(), "--repo", client],
            env=fs.GIT_ENV, capture_output=True, text=True,
        )
        self.assertEqual((done.returncode, done.stdout), (2, ""))
        self.assertIn("inside", done.stderr)
        self.assertIn("--repo", done.stderr)

    def test_work_and_repo_are_required(self):
        for omitted in ("--work", "--repo"):
            with self.subTest(omitted=omitted):
                args = {"--work": self.tmp(), "--repo": self.tmp()}
                del args[omitted]
                code, out, err = run_script("catalog-digest.py", "--framework", "laravel", *(a for kv in args.items() for a in kv))
                self.assertEqual((code, out), (2, ""))
                self.assertIn(omitted, err)

    def test_a_root_outside_the_work_folder_and_the_repo_is_read(self):
        code, out, err = run_script(
            "catalog-digest.py", "--framework", "laravel", "--kanon-root", self.root(), "--work", self.tmp(), "--repo", self.tmp(),
        )
        self.assertEqual((code, err), (0, ""))
        self.assertIn("ORCH-001", out)

    def test_a_malformed_entry_exits_1_with_its_file_and_index_and_no_traceback(self):
        entry = {"scope": "laravel", "status": "active", "family": "orchestration-di", "id": "ORCH-009"}
        for bad in ({**entry, "keyword": "MUST"}, {**entry, "rule": "Text."}, {**entry, "keyword": "MUST", "rule": ["a"]}):
            with self.subTest(bad=sorted(bad)):
                root = self.root()
                path = os.path.join(root, "kanon", "catalog", "orchestration-di.json")
                with open(path, encoding="utf-8") as handle:
                    catalog = json.load(handle)
                catalog["sections"][0]["entries"].append(bad)
                put(root, "kanon/catalog/orchestration-di.json", json.dumps(catalog))
                code, out, err = run_script("catalog-digest.py", "--framework", "laravel", "--kanon-root", root, "--work", self.tmp(), "--repo", self.tmp())
                self.assertEqual(code, 1)
                self.assertIn("orchestration-di.json", err)
                self.assertIn("sections[0].entries[3]", err)
                self.assertNotIn("Traceback", err)

    def test_it_runs_from_the_skill_folder_without_kanon_root(self):
        code, out, err = run_script("catalog-digest.py", "--framework", "laravel", "--work", self.tmp(), "--repo", self.tmp())
        self.assertEqual((code, err), (0, ""))
        self.assertIn("ORCH-001", out)


class NextjsDigest(TempDirs):
    def digest(self, files=None):
        repo, _ = self.nextjs_client(files)
        code, out, err = run_script("catalog-digest.py", "--framework", "nextjs", "--kanon-root", REPO_ROOT, "--work", self.tmp(), "--repo", repo)
        self.assertEqual((code, err), (0, ""), out)
        return out

    def families(self, out):
        return [line[2:].split()[0] for line in out.splitlines() if line.startswith("# ")]

    def in_catalog_order(self, names):
        with open(os.path.join(CATALOG, "families.json"), encoding="utf-8") as handle:
            order = [row["family"] for row in json.load(handle)]
        return [name for name in order if name in names]

    def test_it_prints_every_rule_of_the_families_that_apply_with_keyword_and_first_sentence(self):
        out = self.digest()
        rules = rules_of(out)
        applying = {"structure", "data-and-rendering", "types-and-tests", "ui-a11y-seo", "design-principles", "access-and-security", "tooling", "axios", "plausible"}
        expected = [e for family in self.in_catalog_order(applying) for e in catalog_entries(family)]
        self.assertEqual([rule[1] for rule in rules], [e["id"] for e in expected])
        self.assertIn("DATA-065", [rule[1] for rule in rules])
        by_id = {e["id"]: e for e in expected}
        for _, rule_id, keyword, text in rules:
            self.assertEqual(keyword, by_id[rule_id]["keyword"])
            self.assertNotIn("\n", text)
            self.assertTrue(re.sub(r"\s+", " ", by_id[rule_id]["rule"]).strip().startswith(text), rule_id)

    def test_families_print_in_families_json_order(self):
        out = self.digest()
        self.assertEqual(self.families(out), self.in_catalog_order(self.families(out)))
        self.assertEqual(len(self.families(out)), 9)

    def test_an_add_on_whose_detection_does_not_match_prints_none_of_its_rules(self):
        out = self.digest()
        for family in ("sentry", "radix", "turnstile", "cloudflare", "untrusted-content", "cmdk"):
            self.assertNotIn(family, self.families(out))
        for prefix in ("SENTRY-", "RADIX-", "TURNSTILE-", "CF-", "UNTRUSTED-", "CMDK-"):
            self.assertNotIn("\n" + prefix, "\n" + out)

    def test_an_add_on_prints_once_its_detection_matches(self):
        out = self.digest({"package.json": '{"dependencies": {"@sentry/nextjs": "9.0.0", "axios": "1.0.0"}}\n', "wrangler.jsonc": "{}\n"})
        families = self.families(out)
        self.assertEqual(families, self.in_catalog_order(set(families)))
        self.assertIn("sentry", families)
        self.assertIn("cloudflare", families)
        self.assertIn("SENTRY-001", [rule[1] for rule in rules_of(out)])

    def test_every_family_prints_when_every_detection_matches(self):
        every = '{"dependencies": {"next": "15.0.0", "react-markdown": "9.0.0", "react-syntax-highlighter": "15.0.0", "@sentry/nextjs": "9.0.0", "@radix-ui/react-dialog": "1.0.0", "@heroicons/react": "2.0.0", "axios": "1.0.0", "cmdk": "1.0.0", "@stryker-mutator/core": "8.0.0", "@opennextjs/cloudflare": "1.0.0"}}\n'
        turnstile = "export const src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';\n"
        out = self.digest({"package.json": every, "wrangler.jsonc": "{}\n", "src/components/captcha.tsx": turnstile})
        families = self.families(out)
        self.assertEqual(len(families), 18)
        self.assertEqual(families, self.in_catalog_order(set(families)))
        with open(os.path.join(REPO_ROOT, "kanon", "catalog", "families.json"), encoding="utf-8") as handle:
            nextjs = [row["family"] for row in json.load(handle) if row["family"] in FRAMEWORK_FAMILIES_NEXTJS]
        self.assertEqual(families, nextjs)
        expected = [e["id"] for family in families for e in catalog_entries(family)]
        self.assertEqual([rule[1] for rule in rules_of(out)], expected)

    def test_the_digest_and_silent_on_agree_on_the_families(self):
        repo, info = self.nextjs_client()
        overlay = load_script("check-overlay.py")
        kanon = overlay.load_kanon(REPO_ROOT)
        wanted = overlay.framework_families(kanon, "nextjs", overlay.nextjs_applicable(repo, info["read_at"]))
        self.assertEqual(set(self.families(self.digest())), wanted)

    def test_a_repo_without_a_commit_prints_the_core_families_only(self):
        repo = self.tmp()
        subprocess.run(["git", "init", "-q", "-b", "main", repo], check=True, env=fs.GIT_ENV)
        code, out, err = run_script("catalog-digest.py", "--framework", "nextjs", "--kanon-root", REPO_ROOT, "--work", self.tmp(), "--repo", repo)
        self.assertEqual((code, err), (0, ""))
        self.assertEqual(set(self.families(out)), {"structure", "data-and-rendering", "types-and-tests", "ui-a11y-seo", "design-principles", "access-and-security", "tooling"})

    def test_a_package_json_that_is_not_json_exits_1_without_a_traceback(self):
        repo, _ = self.nextjs_client({"package.json": "{not json"})
        code, out, err = run_script("catalog-digest.py", "--framework", "nextjs", "--kanon-root", REPO_ROOT, "--work", self.tmp(), "--repo", repo)
        self.assertEqual(code, 1)
        self.assertIn("package.json", err)
        self.assertNotIn("Traceback", err)


if __name__ == "__main__":
    unittest.main()
