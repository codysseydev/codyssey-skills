---
name: bootstrap
description: Create a factory product's brain vault (`<slug>-docs`), its event model journey setup, its code repository (`<slug>`) and, when asked, its Next.js frontend repository (`<slug>-frontend`) from templates, then write each code repo's factory project file and prove its recipe from a clean clone. Use after domain design, before the backlog. Not for adding a feature to an existing product and not for creating GitHub repositories.
---

# Bootstrap

Turn a designed product into two local repositories that the factory can work in. The brain vault holds the brief, design and decisions. The code repo holds the application and its recipe. `--frontend nextjs` adds a third repository for a Next.js frontend, with its own recipe. With `--stack none` that frontend is the only code repo.

Order in the factory: brief (`brief-writer`), domain design (bounded contexts, event model), bootstrap, then the backlog (`brief-to-backlog`).

## Inputs

- Name, slug (lowercase kebab-case), one-line pitch. Take them from the approved brief.
- Modules: the bounded contexts, as StudlyCase names. They come from `Architecture/Bounded Contexts.md` in the brain after domain design. Without a brain yet, ask the user for the list and record it there afterwards.
- Stack: `laravel`, `symfony`, `node` or `none`. `node` is a plain Node.js backend (Fastify, PostgreSQL). `none` creates no `<slug>` repo, for a product that is only a frontend. It needs `--frontend` and refuses `--pack`.
- Frontend: `nextjs`, or leave the flag out for a product without one.
- Root folder that will hold `<slug>-docs`, `<slug>` and `<slug>-frontend`.

## Run it

```
python3 ~/.claude/skills/bootstrap/scripts/bootstrap.py \
  --name "Sample Product" --slug sample-product --pitch "One line." \
  --modules Billing,Catalog --stack laravel|symfony|node|none --root ~/Code \
  [--frontend nextjs] [--brain-template PATH_OR_URL] [--pack PATH_OR_URL] \
  [--frontend-pack PATH_OR_URL] [--date YYYY-MM-DD] [--dry-run]
```

Templates default to the `FACTORY_BRAIN_TEMPLATE`, `FACTORY_LARAVEL_PACK`, `FACTORY_SYMFONY_PACK`, `FACTORY_NODE_PACK` and `FACTORY_NEXTJS_PACK` environment variables, then to the template repositories on GitHub (`brain-template` is private, so cloning it needs your `gh` login; `laravel-template`, `symfony-template`, `node-template` and `nextjs-template` are public). `--pack` overrides the backend's template and `--frontend-pack` the frontend's. A GitHub URL is cloned to a temp dir. A local path is used as is.

The frontend recipe runs on the host, not in Docker. It needs Node 26 and pnpm 11, and ports 4010 and 3100 free: its Playwright step reuses a server that already listens there, so it would test that server and not the new repo.

The Node recipe runs Node on the host and PostgreSQL in Docker. It needs Node 26, pnpm and Docker. Docker picks a free port for the database. The Compose project is `<slug>-factory`, and the recipe's teardown removes it with its volume, so do not run the recipe of one product in two places at once.

The Node pack checks its input more strictly than this script. It refuses for example a slug over 50 characters, Markdown characters in the name or the pitch, and a module named `Health`, `Shared` or `Services`. It refuses after the brain was created, so delete the brain folder before the next run.

The script refuses if a folder it would create (`<root>/<slug>-docs`, `<root>/<slug>` or `<root>/<slug>-frontend`) exists and is not empty. It ignores `<slug>` with `--stack none`, and `<slug>-frontend` without `--frontend`. It prints a JSON report and exits 0 only when every step passed.

## What it does

1. Brain: runs the brain template's `scripts/new-brain.py` into `<root>/<slug>-docs`. The brain has its own `CLAUDE.md`, structure checker and skills.
2. Event model setup: copies `product.py` and `wb_state.json` from the `event-model` skill's `examples/sample-product/` into `Architecture/event-model-generator/` in the brain and sets the product name. It writes an empty `j01.py` named after the product (`lanes=[]`, `slices=[]`, no hot spots). It adds `.wb/` to the brain's `.gitignore`, runs `wb.py --product <dir> check` and `plan` (both must pass; `plan` skips boards that have no URL yet), reruns the brain's own checker, and commits in the brain.
3. Code repos: runs the pack's `scripts/new-repo.py --name --slug --pitch --target [--modules] [--date]` into `<root>/<slug>`, then the frontend pack's into `<root>/<slug>-frontend`. Packs are pluggable: the Laravel, Symfony, Node and Next.js packs keep the same `new-repo.py` contract. The frontend pack gets the bare slug, because it adds `-frontend` itself, and makes one feature folder per module.
4. Playbook: runs `factory-onboard`'s `write-playbook.py` on each new code repo, then again with `--check`, which fails unless `.factory/playbook.md` has all seven sections. It commits the file as "Add the factory project file". The sections the repo gives nothing for read `None yet.`, and `## Post-merge` reads `none` for the deploy check and for Sentry, plus a line about the failure simulator.
5. Recipe: runs `factory-onboard`'s `prove-recipe.py` on each new code repo, from a clean clone. The pack writes `.factory/recipe.yml`, and this step proves it.

Steps 3 to 5 each finish for every code repo before the next one starts, so the slow recipe proofs come last.

The report lists these as `steps` and carries the playbook script's JSON under `playbook` and the recipe proof's under `evidence`. The frontend's steps start with "frontend", and its data is under `frontend`, as `repo`, `playbook` and `evidence`. With `--stack none` the top-level `repo` is null, and `playbook` and `evidence` are only under `frontend`. The playbook is a starter. Refine it with `factory-onboard`.

The journey is empty on purpose. Domain design adds the product's lanes, slices and further journeys, and the first feature fills `j01.py` at its plan stage. Its boards are placeholders until then.

## Dry run

`--dry-run` is local git only. Without it the report also tells the session to run `factory-onboard` on each code repo, which opens a PR for the recipe and the playbook. In a dry run both stay committed locally and no PR is opened. The script never creates a GitHub repository and never pushes, with or without the flag.

## After the script

- Creating `<slug>-docs`, `<slug>` and `<slug>-frontend` on GitHub (private) is a separate step. The session does it with `gh`, and only after the user says yes. Push them after that.
- A Laravel or Symfony product's `.ai/rules/` files (except `index.md`) are copies of the Kanon references under `kanon/` in codyssey-skills. Laravel and Symfony products both carry `scripts/sync-rules.py`: run `python3 scripts/sync-rules.py` from the product root to rewrite the copies, and `python3 scripts/sync-rules.py --check` to detect drift (exit 1, writes nothing). Rules the product owns go in `.ai/rules/local-*.md`, which the script never reports or touches (per the "Rule copies" section of the `laravel-template` and `symfony-template` READMEs). A Next.js product carries rule copies too, `index.md` included, but no `sync-rules.py`. Its copies are synced in `nextjs-template` (see "Rule copies" in that README), so never edit them in the product. A Node product has no `.ai/rules/` and no `sync-rules.py`. Its Kanon copies are the skill folders in `.claude/skills/`, synced in `node-template` with `scripts/sync-skills.py` (see "Skill copies" in that README), so never edit them in the product.
- The failure simulator (codysseydev/codyssey-failure-sim) covers a repo only when its `targets.yml` lists it, and today it can run only the Codyssey backend, so a new product's PRs get the gate result `not-applied`. Covering a product needs an owner change in that repo (an entry, a scenario folder and stack support for that product); see its README "Adding a product". The generated playbook's `## Post-merge` section says the same.
- Boards are not created here. Create them later, per the `event-model` skill, once the journeys exist.
- Write the next steps into the brain's `Ideas/Build Log.md` and commit.

## If it fails

The script leaves what it created, so read the report's `error`, fix the cause, delete the folders this run created (`brain`, `repo` and `frontend.repo` in the report) yourself, and run again. A failed recipe proof means the pack's repo does not pass its own checks on a clean clone: report the failing step and its output tail, and do not edit the recipe to hide it.
