#!/usr/bin/env node
// Checks Explore section files (explore-section/3) and catalogs (explore-catalog/1) with the same rules the module
// builder runs (section-checks.mjs, and make-check.mjs when makers are available).
//
//   node scripts/explore/validate-section.mjs sections/genesis.flood.json catalogs/genesis.json [...]
//        [--bibles <folder with bible_kjv.db, bible_bsb.db, bible_asv.db>] [--limits <json file>]
//        [--badges <badges.json>] [--makers <module>] [--seeds 2] [--strict] [--quiet]
//
// Without --bibles the rules that need verse text are skipped (the output says so). --badges defaults to the
// badges.json beside the section's folder; it gives each section its planned minutes and steps. A section is made
// with the makers only when they exist (see make-check.mjs), --bibles is given and the badge's catalog is found
// in the catalogs folder beside the sections.
// Exit code 0 = no errors (warnings are allowed unless --strict).
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCatalog, checkSection } from './section-checks.mjs';
import { checkMade, loadMakers } from './make-check.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const bibleDir = opt('--bibles');
const limitsFile = opt('--limits');
const badgesFile = opt('--badges');
const makersPath = opt('--makers');
const seeds = Number(opt('--seeds') ?? 2);
const limits = limitsFile ? JSON.parse(readFileSync(limitsFile, 'utf8')) : undefined;
const strict = flag('--strict');
const quiet = flag('--quiet');
if (!args.length) { console.error('Give one or more section or catalog files.'); process.exit(2); }

const dbs = {};
if (bibleDir) {
  const Database = createRequire(join(repoRoot, 'package.json'))('better-sqlite3');
  for (const abbr of ['kjv', 'bsb', 'asv']) {
    const file = join(bibleDir, `bible_${abbr}.db`);
    if (existsSync(file)) dbs[abbr.toUpperCase()] = new Database(file, { readonly: true });
  }
  if (!dbs.KJV) { console.error(`No KJV module in ${bibleDir}.`); process.exit(2); }
}
const clean = (t) => String(t).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const versesOf = bibleDir
  ? (abbr, a, z) => dbs[abbr].prepare('SELECT verse_id AS id, text FROM bible_verse WHERE verse_id BETWEEN ? AND ? ORDER BY verse_id').all(a, z).map((r) => ({ id: r.id, text: clean(r.text) }))
  : undefined;
const makers = await loadMakers({ path: makersPath });
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

let bad = 0;
for (const file of args) {
  let r;
  try {
    const d = readJson(file);
    const base = { fileName: basename(file), versesOf, bibles: Object.keys(dbs), limits };
    if (d.format === 'explore-catalog/1') r = checkCatalog(d, base);
    else {
      const badgesPath = badgesFile ?? join(dirname(file), '..', 'badges.json');
      const badge = existsSync(badgesPath) ? readJson(badgesPath).badges?.find((b) => b.key === d.badge) : undefined;
      const meta = badge?.sections?.find((s) => s.key === d.section);
      r = checkSection(d, { ...base, meta });
      const catalogPath = join(dirname(file), '..', 'catalogs', `${String(d.badge).replace(/^kth\./, '')}.json`);
      if (!r.errors.length && versesOf && existsSync(catalogPath)) {
        const made = checkMade({ makers, section: d, badge, catalog: readJson(catalogPath), versesOf, bibles: Object.keys(dbs), seeds });
        r.errors.push(...made.errors); r.warnings.push(...made.warnings); r.lines.push(...(made.skipped ? [`  note: ${made.skipped}`] : made.lines));
      }
    }
  } catch (e) { r = { errors: [`file: not valid JSON (${e.message})`], warnings: [], lines: [] }; }
  if (!quiet) console.log(r.lines.join('\n'));
  for (const e of r.errors) console.log(`  ERROR ${e}`);
  for (const w of r.warnings) console.log(`  warn  ${w}`);
  console.log(`${basename(file)}: ${r.errors.length} errors, ${r.warnings.length} warnings\n`);
  if (r.errors.length || (strict && r.warnings.length)) bad++;
}
process.exit(bad ? 1 : 0);
