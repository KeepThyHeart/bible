#!/usr/bin/env node
/**
 * `upsertModule` copies a module's own `module_info.metadata` (where
 * `display_versification` lives) into `module_metadata.metadata`, which is what
 * the apps' module lists read.
 *
 * Usage:  node scripts/init/module-metadata.test.js
 */
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const { upsertModule, moduleInfoMetadata } = require('./index');
const Database = require(require.resolve('better-sqlite3', { paths: [path.join(__dirname, '../../apps/web')] }));

assert.equal(moduleInfoMetadata({ metadata: '{"display_versification":"synodal"}' }), '{"display_versification":"synodal"}');
assert.equal(moduleInfoMetadata({ metadata: '' }), null);
assert.equal(moduleInfoMetadata({ metadata: 'not json' }), null);
assert.equal(moduleInfoMetadata({ metadata: '[1]' }), null);
assert.equal(moduleInfoMetadata({}), null);

const db = new Database(':memory:');
db.exec(`CREATE TABLE module_metadata (
  module_id INTEGER PRIMARY KEY, module_type TEXT, module_name TEXT, abbreviation TEXT, version TEXT,
  language_code TEXT, installed_date TEXT, last_updated TEXT, database_path TEXT, size_bytes INTEGER,
  is_indexed INTEGER, features TEXT, module_uuid TEXT UNIQUE, metadata TEXT)`);
const log = { info() {}, warn() {}, error() {} };
const info = { module_type: 'bible', full_name: 'Syn', abbreviation: 'SYN', language_code: 'ru', module_uuid: 'u1',
  metadata: '{"display_versification":"synodal"}' };

assert.equal(upsertModule(db, { info, file: 'bible_syn.db', size: 1 }, log), 'inserted');
assert.equal(db.prepare('SELECT metadata FROM module_metadata').get().metadata, info.metadata);

// An existing row without metadata is filled on the next run; a module without metadata keeps what the row has.
db.prepare('UPDATE module_metadata SET metadata = NULL').run();
upsertModule(db, { info, file: 'bible_syn.db', size: 1 }, log);
assert.equal(db.prepare('SELECT metadata FROM module_metadata').get().metadata, info.metadata);
upsertModule(db, { info: { ...info, metadata: null }, file: 'bible_syn.db', size: 1 }, log);
assert.equal(db.prepare('SELECT metadata FROM module_metadata').get().metadata, info.metadata);
console.log('module-metadata: ok');
