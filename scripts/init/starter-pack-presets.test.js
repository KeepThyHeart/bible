#!/usr/bin/env node
/**
 * The recommended sets in `starter-packs.json` are installable from the setup
 * script by name (`--select=essentials`), resolving each `module_id` against
 * the catalog and skipping the ones a catalog does not offer.
 *
 * Usage:  node scripts/init/starter-pack-presets.test.js
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { selectByName, catalogPackPresets, mergeModules } = require('./catalog');
const { PRESETS, readStarterPackPresets } = require('./index');

const entries = [
  { module_id: 'bible_kjv', abbreviation: 'KJV' },
  { module_id: 'bible_webbe', abbreviation: 'WEBBE' },
  { module_id: 'commentary_mhc', abbreviation: 'MHC' },
  { module_id: 'xref_tsk', abbreviation: 'TSKxref' },
];

// Every pack in the shipped file becomes a preset named by its pack_id.
const shipped = JSON.parse(fs.readFileSync(
  path.join(__dirname, '../../packages/core/src/Data/Core/starter-packs.json'), 'utf8'));
for (const pack of shipped.packs) {
  assert.deepEqual(PRESETS[pack.pack_id], pack.module_ids, `preset ${pack.pack_id} matches the file`);
}

// Selecting a pack by name picks the modules the catalog offers, by module_id,
// and reports the rest as unavailable rather than failing.
{
  const { picked, unknown, unavailable } = selectByName(['essentials'], entries, PRESETS);
  assert.deepEqual(picked.map((e) => e.abbreviation), ['KJV', 'WEBBE', 'MHC', 'TSKxref']);
  assert.deepEqual(unknown, []);
  assert.ok(unavailable.includes('commentary_gill'), 'a module the catalog lacks is reported');
}

// Abbreviations still work, and win over a module_id spelled the same.
{
  const { picked } = selectByName(['KJV'], entries, PRESETS);
  assert.deepEqual(picked.map((e) => e.module_id), ['bible_kjv']);
}

// The dev presets keep their names even if a pack reuses one.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'packs-'));
  const file = path.join(dir, 'packs.json');
  fs.writeFileSync(file, JSON.stringify({ packs: [{ pack_id: 'demo', module_ids: ['bible_kjv'] }, { pack_id: 'bad' }] }));
  assert.deepEqual(readStarterPackPresets(file), { demo: ['bible_kjv'] }, 'a malformed pack is skipped');
  fs.rmSync(dir, { recursive: true, force: true });
}
// Several language catalogs: modules merge, and each catalog's published
// starter pack becomes a preset (case-insensitive), first publisher wins.
{
  const quiet = { warn() {}, info() {}, error() {} };
  const mk = (lang, ids, packs) => ({
    catalogUrl: `https://x/modules/${lang}/catalog.json`,
    catalog: {
      modules: ids.map((id) => ({ module_id: id, abbreviation: id.toUpperCase(), language_code: lang })),
      starter_packs: packs,
    },
  });
  const catalogs = [
    mk('en', ['bible_kjv'], undefined),
    mk('ru', ['bible_synodal', 'dictionary_ru'], [{ pack_id: 'starter-ru', module_ids: ['bible_synodal', 'dictionary_ru'] }, { pack_id: 'bad' }, null]),
    mk('zh-Hans', ['bible_cuv'], [{ pack_id: 'starter-zh-hans', module_ids: ['bible_cuv', 7] }, { pack_id: 'starter-ru', module_ids: ['nope'] }]),
  ];
  const { entries } = mergeModules(catalogs, quiet);
  const presets = catalogPackPresets(catalogs);
  assert.deepEqual(presets, { 'starter-ru': ['bible_synodal', 'dictionary_ru'], 'starter-zh-hans': ['bible_cuv'] });
  const { picked } = selectByName(['starter-ZH-Hans', 'starter-ru'], entries, presets);
  assert.deepEqual(picked.map((e) => e.module_id), ['bible_cuv', 'bible_synodal', 'dictionary_ru']);
}
assert.ok(PRESETS.starter.includes('KJV') && PRESETS.tests.includes('MHC'), 'starter and tests presets remain');

console.log('starter-pack-presets: ok');
