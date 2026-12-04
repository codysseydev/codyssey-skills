#!/usr/bin/env python3
"""Print one line per Kanon rule of a framework, so the mapping step reads a digest and not the reference files.

  catalog-digest.py --framework <laravel|symfony> --work <dir> --repo <dir> [--kanon-root <dir>]

Rules are grouped by family, in the order of kanon/catalog/families.json, for the families that apply to
the framework (the set check-overlay.py uses for `Silent on`). A family line is `# <family> (<prefix>)`.
A rule line is `<ID><TAB><keyword><TAB><first sentence of the rule text>`. Note entries, a family with no
catalog file, and the files in kanon/catalog that are not family catalogs (families.json, schema.json) are skipped.
A Kanon root inside --work or --repo is refused, a default root included, as check-overlay.py refuses it.
Exit 0, 1 when a catalog file cannot be read, 2 for bad usage. Stdlib only.
"""
import argparse
import importlib.util
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = os.path.dirname(HERE)
SENTENCE_END = re.compile(r"[.!?](?=\s+[A-Z`*(\[]|$)")


def _sibling(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_").removesuffix(".py"), os.path.join(HERE, name))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def first_sentence(rule):
    """The first sentence of the first line of a rule text, whitespace collapsed."""
    line = re.sub(r"\s+", " ", next((l for l in rule.splitlines() if l.strip()), "")).strip()
    found = SENTENCE_END.search(line)
    return line[:found.end()] if found else line


def digest(root, framework, overlay):
    """The output lines for framework from the catalog under root. Raises ValueError naming a catalog file that cannot be read."""
    try:
        with open(os.path.join(root, overlay.FAMILIES), encoding="utf-8") as handle:
            kanon = {"families": json.load(handle)}
        wanted = overlay.framework_families(kanon, framework)
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise ValueError(f"families.json: cannot be read as a list of families: {error}")
    lines = []
    for family in kanon["families"]:
        name = family["family"]
        path = os.path.join(root, "kanon", "catalog", name + ".json")
        if name not in wanted or not os.path.isfile(path):
            continue
        try:
            with open(path, encoding="utf-8") as handle:
                catalog = json.load(handle)
            entries = []
            for s_index, section in enumerate(catalog["sections"]):
                for e_index, e in enumerate(section["entries"]):
                    if not isinstance(e, dict) or "id" not in e:
                        continue
                    if not all(isinstance(e.get(field), str) for field in ("id", "keyword", "rule")):
                        raise ValueError(f"{name}.json sections[{s_index}].entries[{e_index}]: an entry with an id needs a string id, keyword and rule")
                    entries.append(e)
        except (OSError, ValueError, KeyError, TypeError) as error:
            raise ValueError(f"{name}.json: cannot be read as a family catalog: {error}")
        lines.append(f"# {name} ({family['prefix']})")
        lines.extend(f"{e['id']}\t{e['keyword']}\t{first_sentence(e['rule'])}" for e in entries)
    return lines


def main(argv=None):
    parser = argparse.ArgumentParser(description="Print one line per Kanon rule of a framework.")
    parser.add_argument("--framework", required=True, choices=("laravel", "symfony"))
    parser.add_argument("--kanon-root", help="a folder that holds kanon/catalog/families.json")
    parser.add_argument("--work", required=True, help="the work folder; the Kanon root may not sit inside it")
    parser.add_argument("--repo", required=True, help="the client repo; the Kanon root may not sit inside it")
    args = parser.parse_args(argv)
    overlay = _sibling("check-overlay.py")
    root = args.kanon_root or overlay.default_kanon_root(SKILL)
    if root is None:
        print(f"no {overlay.FAMILIES} under the skill folder or the repo root: pass --kanon-root", file=sys.stderr)
        return 2
    problem = overlay.root_problem(root, args.work, args.repo)
    if problem:
        print(problem, file=sys.stderr)
        return 2
    try:
        lines = digest(root, args.framework, overlay)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
