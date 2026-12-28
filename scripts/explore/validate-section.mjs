#!/usr/bin/env node
// Checks Explore section files with the same rules the module builder runs (section-checks.mjs).
//
//   node scripts/explore/validate-section.mjs sections/genesis.flood.json [more.json ...]
//        [--bibles <folder with bible_kjv.db, bible_bsb.db, bible_asv.db>] [--limits <json file>] [--strict] [--quiet]
//
// Without --bibles the rules that need verse text are skipped (the output says so).
// Exit code 0 = no errors (warnings are allowed unless --strict).
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSection } from './section-checks.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const bibleDir = opt('--bibles');
const limitsFile = opt('--limits');
const limits = limitsFile ? JSON.parse(readFileSync(limitsFile, 'utf8')) : undefined;
const strict = flag('--strict');
const quiet = flag('--quiet');
if (!args.length) { console.error('Give one or more section files.'); process.exit(2); }

const dbs = {};
if (bibleDir) {
  const Database = createRequire(join(repoRoot, 'package.json'))('better-sqlite3');
  for (const abbr of ['kjv', 'bsb', 'asv']) {
    const file = join(bibleDir, `bible_${abbr}.db`);
    if (existsSync(file)) dbs[abbr.toUpperCase()] = new Database(file, { readonly: true });
  }
  if (!dbs.KJV) { console.error(`No KJV module in ${bibleDir}.`); process.exit(2); }
}
const versesOf = bibleDir
  ? (abbr, a, z) => dbs[abbr].prepare('SELECT verse_id AS id, text FROM bible_verse WHERE verse_id BETWEEN ? AND ? ORDER BY verse_id').all(a, z)
  : undefined;

let bad = 0;
for (const file of args) {
  let r;
  try {
    r = checkSection(JSON.parse(readFileSync(file, 'utf8')), { fileName: basename(file), versesOf, bibles: Object.keys(dbs), limits });
  } catch (e) { r = { errors: [`file: not valid JSON (${e.message})`], warnings: [], lines: [] }; }
  if (!quiet) console.log(r.lines.join('\n'));
  for (const e of r.errors) console.log(`  ERROR ${e}`);
  for (const w of r.warnings) console.log(`  warn  ${w}`);
  console.log(`${basename(file)}: ${r.errors.length} errors, ${r.warnings.length} warnings\n`);
  if (r.errors.length || (strict && r.warnings.length)) bad++;
}
process.exit(bad ? 1 : 0);
