/**
 * Tiny module files for the on-device project. Bible, commentary and dictionary come from the committed fixture
 * (`fixtures/bible-data/modules`); the module types the fixture lacks (cross references, topical index, Strong's
 * lexicon) are generated here from core's own schemas, a handful of rows each, so no real data is needed.
 */
import { mkdirSync, readFileSync, rmSync } from 'fs';
import { join, resolve } from 'path';
import Database from 'better-sqlite3-web';
import { getSchemaSql } from '@bible/core';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..', '..');
const FIXTURE = join(repoRoot, 'fixtures', 'bible-data', 'modules');

export interface PoolFile {
  /** Name in the pool (`<ABBR>.db`). */
  name: string;
  bytes: Uint8Array;
}

function infoRow(db: InstanceType<typeof Database>, type: string, format: string, abbr: string, fullName: string, uuid: string): void {
  db.prepare(
    `INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, content_version, compression, language_code, license_spdx, copyright)
     VALUES (1, ?, ?, ?, ?, ?, '1.0', 'none', 'en', 'PD', 'Public Domain')`,
  ).run(uuid, type, abbr, fullName, format);
}

/** John 3:16-17 as absolute verse ids (book*1000000 + chapter*1000 + verse). */
const J316 = 43003016;
const J317 = 43003017;

function buildXref(path: string): void {
  const db = new Database(path);
  db.exec(getSchemaSql('CrossReference'));
  infoRow(db, 'cross_reference', 'cross-reference-module', 'TSKxref', 'Test cross references', '00000000-0000-4000-8000-0000000000a1');
  const grp = db.prepare('INSERT INTO cross_reference_group (verse_id_start, verse_id_end, phrase, sort_order) VALUES (?, ?, ?, ?)');
  const link = db.prepare(
    `INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end, link_type, sort_order)
     VALUES ('cross_reference_group', ?, ?, ?, 'cross_reference', ?)`,
  );
  const g1 = Number(grp.run(J316, J316, 'For God so loved the world', 1).lastInsertRowid);
  [1003015, 45005008, 62004009].forEach((v, i) => link.run(g1, v, v, i + 1));
  const g2 = Number(grp.run(J317, J317, 'God sent not his Son', 1).lastInsertRowid);
  [62004014].forEach((v, i) => link.run(g2, v, v, i + 1));
  db.close();
}

function buildTopical(path: string): void {
  const db = new Database(path);
  db.exec(getSchemaSql('TopicalIndex'));
  infoRow(db, 'topical_index', 'topical-index-module', 'NaveTopics', 'Test topical index', '00000000-0000-4000-8000-0000000000a2');
  const topic = db.prepare('INSERT INTO topic (parent_topic_id, name, sort_order) VALUES (?, ?, ?)');
  const link = db.prepare(
    `INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end, link_type, sort_order)
     VALUES ('topic', ?, ?, ?, 'reference', ?)`,
  );
  const love = Number(topic.run(null, 'Love of God', 1).lastInsertRowid);
  const toward = Number(topic.run(love, 'Toward the world', 1).lastInsertRowid);
  [J316, 45005008].forEach((v, i) => link.run(toward, v, v, i + 1));
  const faith = Number(topic.run(null, 'Faith', 2).lastInsertRowid);
  [J316, J317].forEach((v, i) => link.run(faith, v, v, i + 1));
  db.close();
}

const STRONGS: Array<[string, string, string]> = [
  ['03588', 'ὁ', "3588 ὁ ho {ho} including the feminine he {hay}, and the neuter to {to}; the definite article; the:--the, this, that, one, he, she, it, they."],
  ['01063', 'γάρ', "1063 γάρ gar {gar} a primary particle; properly, assigning a reason (used in argument, explanation or intensification):--and, as, because, but, even, for, indeed, no doubt, seeing, then, therefore, verily, what, why, yet."],
  ['02316', 'θεός', "2316 θεός theos {theh'-os} of uncertain affinity; a deity, especially (with 3588) the supreme Divinity:--God, god."],
  ['00025', 'ἀγαπάω', "25 ἀγαπάω agapao {ag-ap-ah'-o} perhaps from agan (much); to love (in a social or moral sense):--(be-) love(-ed)."],
  ['03056', 'λόγος', "3056 λόγος logos {log'-os} from 3004; something said (including the thought); by implication, a topic (subject of discourse):--word, saying, account."],
];

function buildStrongs(path: string): void {
  const db = new Database(path);
  db.exec(getSchemaSql('Dictionary'));
  infoRow(db, 'dictionary', 'dictionary-module', 'StrongsGreek', "Strong's Greek (test)", '00000000-0000-4000-8000-0000000000a3');
  const ins = db.prepare('INSERT INTO dictionary_entry (entry_key, word, definition) VALUES (?, ?, ?)');
  for (const [key, , def] of STRONGS) ins.run(key, key, def);
  db.close();
}

/** Builds the generated modules into `dir` and returns every file to seed, in install order. */
export function buildPoolFiles(dir: string): PoolFile[] {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const gen: Array<[string, (p: string) => void]> = [
    ['TSKxref.db', buildXref],
    ['NaveTopics.db', buildTopical],
    ['StrongsGreek.db', buildStrongs],
  ];
  const out: PoolFile[] = [];
  const fromFixture: Array<[string, string]> = [
    ['KJV.db', 'bible_kjv.db'],
    ['Barnes.db', 'commentary_barnes.db'],
    ['AmTract.db', 'dictionary_amtract.db'],
  ];
  for (const [name, file] of fromFixture) out.push({ name, bytes: new Uint8Array(readFileSync(join(FIXTURE, file))) });
  for (const [name, build] of gen) {
    const p = join(dir, name);
    build(p);
    out.push({ name, bytes: new Uint8Array(readFileSync(p)) });
  }
  return out;
}

