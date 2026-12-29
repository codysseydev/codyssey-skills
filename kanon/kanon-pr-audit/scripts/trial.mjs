#!/usr/bin/env node
// The rule files of a trial: the candidate rules of the named families, in the form of a reference file, for auditors that
// try them on real code before anybody makes them active.
//
//   node trial.mjs --families <family>,<family> --out <dir> [--catalog <dir>]
//
// Writes one <out>/<family>.md per family with its candidate entries only, and removes the other .md files there. A reference
// file never shows a candidate, so the text comes from the rule catalog (default: kanon/catalog next to this skill). An
// installed copy of the skill has no catalog: run this script from a checkout of codysseydev/codyssey-skills. The other
// scripts take the folder as --trial-references. Nothing here makes a rule active.
//
// Plain node, no packages. Exit 0 on success, 1 on an unexpected error, 2 on bad input.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { InputError } from './app-router.mjs';
import { trialMarker } from './findings.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KANON = path.join(HERE, '..', '..');
const RENDERER = path.join(KANON, 'scripts', 'catalog.mjs');
const CHECKOUT = 'run trial.mjs from a checkout of codysseydev/codyssey-skills';

const isRule = (entry) => entry.id !== undefined;
const isCandidate = (entry) => isRule(entry) && entry.status === 'candidate';
const candidatesOf = (catalog) => catalog.sections.flatMap((section) => section.entries.filter(isCandidate));

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new InputError(`cannot read ${file}: ${error.message}; ${CHECKOUT}`);
  }
}

// The families of families.json that have a catalog file: a view row (core) is made from the others and has none.
function catalogFamilies(dir) {
  return readJson(path.join(dir, 'families.json')).filter((row) => row.view === undefined).map((row) => row.family);
}

// The text of a family's trial file. `render` is the one of kanon/scripts/catalog.mjs, which writes the active entries: it
// gets the candidates as if they were active, and no other rule. The notes of the family stay.
export function trialText(catalog, render) {
  const sections = catalog.sections.map((section) => ({
    ...section,
    entries: section.entries.filter((entry) => !isRule(entry) || isCandidate(entry)).map((entry) => (isRule(entry) ? { ...entry, status: 'active' } : entry)),
  }));
  const generated = /^<!-- Generated from .* -->$/m;
  return render({ ...catalog, sections }).text.replace(generated, trialMarker(catalog.family));
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!['--families', '--out', '--catalog'].includes(argv[i])) throw new InputError(`bad argument ${argv[i]}`);
    if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new InputError(`${argv[i]} has no value`);
    if (args[key] !== undefined) throw new InputError(`${argv[i]} given twice`);
    args[key] = argv[i + 1];
  }
  for (const key of ['families', 'out']) if (args[key] === undefined) throw new InputError(`missing --${key}`);
  return args;
}

async function run(argv) {
  const args = parseArgs(argv);
  const dir = args.catalog ?? path.join(KANON, 'catalog');
  if (!existsSync(dir)) throw new InputError(`there is no rule catalog at ${dir}; ${CHECKOUT}`);
  if (!existsSync(RENDERER)) throw new InputError(`there is no ${RENDERER}; ${CHECKOUT}`);
  const known = catalogFamilies(dir);
  const load = (family) => readJson(path.join(dir, `${family}.json`));
  const withCandidates = () => known.filter((family) => candidatesOf(load(family)).length > 0).join(', ') || 'none';
  const catalogs = [];
  for (const family of new Set(args.families.split(',').map((name) => name.trim()))) {
    if (!known.includes(family)) throw new InputError(`"${family}" is not a family of the rule catalog; families with candidate rules: ${withCandidates()}`);
    const catalog = load(family);
    if (candidatesOf(catalog).length === 0) throw new InputError(`the family "${family}" has no candidate rule; families with candidate rules: ${withCandidates()}`);
    catalogs.push(catalog);
  }
  const { render } = await import(pathToFileURL(RENDERER).href);
  const texts = new Map(catalogs.map((catalog) => [catalog.family, trialText(catalog, render)]));
  try {
    writeFolder(args.out, texts);
  } catch (error) {
    throw error instanceof InputError ? error : new InputError(`cannot write to --out ${args.out}: ${error.message}`);
  }
  for (const catalog of catalogs) console.log(`${catalog.family}: ${candidatesOf(catalog).length} candidate rule(s), ${path.join(args.out, `${catalog.family}.md`)}`);
  return 0;
}

// Everything in the folder is read as a trial rule file, so a family of an earlier trial must not stay.
function writeFolder(out, texts) {
  mkdirSync(out, { recursive: true });
  const old = readdirSync(out).filter((name) => name.endsWith('.md'));
  const foreign = old.find((name) => !readFileSync(path.join(out, name), 'utf8').split('\n').includes(trialMarker(name.slice(0, -3))));
  if (foreign !== undefined) throw new InputError(`--out ${out} holds ${foreign}, which trial.mjs did not write: name an empty folder`);
  for (const name of old) rmSync(path.join(out, name));
  for (const [family, text] of texts) writeFileSync(path.join(out, `${family}.md`), text);
}

export async function main(argv) {
  try {
    return await run(argv);
  } catch (error) {
    const known = error instanceof InputError;
    console.error(`trial.mjs: ${known ? '' : 'unexpected error: '}${String(error?.message ?? error).split('\n')[0]}`);
    return known ? 2 : 1;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = await main(process.argv.slice(2));
