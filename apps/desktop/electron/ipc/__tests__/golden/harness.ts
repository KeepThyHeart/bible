/**
 * Shared harness for the golden (snapshot) tests of the desktop IPC channels (task 0279 r2, S0.2).
 *
 * The goldens pin the exact reply envelope (`{ ok, value }` / `{ ok: false, error }`) of every
 * channel in route groups G1-G8, run against small SQLite module fixtures built on the fly from the
 * canonical schemas. They pass on today's code; the core-services refactor must leave them unchanged.
 *
 * Each test file wires this in with the same few `vi.mock` lines (see any `*.test.ts` next to this
 * file): `electron` (a fake `ipcMain` that records handlers here), `electron-log`, and `appPaths`
 * (every path points into one temp directory that this module creates when it is first imported).
 * Nothing here imports `electron`, so the mock factories can import this file.
 */
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { expect, it } from 'vitest';
import { tmpdir } from 'os';
import { basename, dirname, join } from 'path';
import { loadSchemaSql } from '@bible/core';

/** Whether the native SQLite binding loads (tests skip when it does not, as the other desktop tests do). */
export const nativeSqliteAvailable = ((): boolean => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Database = require('better-sqlite3-multiple-ciphers');
    new Database(':memory:').close();
    return true;
  } catch {
    return false;
  }
})();

export const ROOT = mkdtempSync(join(tmpdir(), 'golden-ipc-'));
export const DATA = join(ROOT, 'data');
export const USER_DATA = join(ROOT, 'userData');
export const MAIN_DB = join(ROOT, 'main.db');
mkdirSync(join(DATA, 'modules'), { recursive: true });
mkdirSync(join(DATA, 'users'), { recursive: true });
mkdirSync(USER_DATA, { recursive: true });

export function cleanupRoot(): void {
  rmSync(ROOT, { recursive: true, force: true });
}

// ---- handler registry (filled by the fake ipcMain) -----------------------------------------------

type Listener = (event: unknown, ...args: unknown[]) => unknown;
export const handlers = new Map<string, Listener>();

export const fakeIpcMain = {
  handle: (channel: string, fn: Listener) => void handlers.set(channel, fn),
  removeHandler: (channel: string) => void handlers.delete(channel),
  on: () => undefined,
  once: () => undefined,
};

export function electronMock(): Record<string, unknown> {
  return {
    ipcMain: fakeIpcMain,
    app: { getPath: () => USER_DATA, isPackaged: false, getLocale: () => 'en-US', getVersion: () => '0.0.0-test' },
    dialog: {},
    BrowserWindow: { getAllWindows: () => [] },
  };
}

export const logMock = (): { default: Record<string, () => void> } => ({
  default: { info() {}, warn() {}, error() {}, debug() {}, verbose() {}, silly() {}, scope: () => ({ info() {}, warn() {}, error() {}, debug() {} }) } as never,
});

/** Overrides for `utils/appPaths` (merged over the real module by each test's `vi.mock`). */
export function appPathsOverrides(): Record<string, unknown> {
  return {
    getDataPath: () => DATA,
    getUserDataPath: () => USER_DATA,
    getUserModulesPath: () => join(DATA, 'modules'),
    resolveModulePath: (rel: string) => join(DATA, rel),
    resolveMainDbPath: () => MAIN_DB,
    getBundledMainDbPath: () => MAIN_DB,
  };
}

// ---- calling a channel ----------------------------------------------------------------------------

/** Replace the temp root so snapshots do not depend on where the test ran. */
function scrub(value: unknown): unknown {
  const text = JSON.stringify(value, (_k, v) => (v === undefined ? '__undefined__' : typeof v === 'bigint' ? Number(v) : v));
  if (text === undefined) return '__undefined__';
  return JSON.parse(text.split(ROOT).join('<ROOT>'), (_k, v) =>
    typeof v === 'string' && /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d/.test(v) && !v.startsWith('2026-01-01') ? '<TIMESTAMP>' : v,
  );
}

/** Call a registered channel and return its scrubbed envelope. Throws if it was never registered. */
export async function call(channel: string, ...args: unknown[]): Promise<unknown> {
  const fn = handlers.get(channel);
  if (!fn) throw new Error(`No handler registered for ${channel}`);
  return scrub(await fn({ sender: { id: 1 } }, ...args));
}

// ---- fixture building -----------------------------------------------------------------------------

type Db = { exec(sql: string): void; prepare(sql: string): { run(...a: unknown[]): unknown }; close(): void };

function openRaw(file: string): Db {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const Database = require('better-sqlite3-multiple-ciphers');
  return new Database(file) as Db;
}

const SCHEMAS = join(__dirname, '..', '..', '..', '..', '..', '..', 'packages', 'core', 'sql', 'schemas', 'initial');
export const schemaSql = (name: string): string => loadSchemaSql(join(SCHEMAS, `${name}.sql`));

export const ABBR_UUID: Record<string, string> = {};
let uuidCounter = 0;
const uuidFor = (abbr: string): string => (ABBR_UUID[abbr] ??= `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, '0')}`);

interface InfoOpts {
  type: string;
  abbr: string;
  name: string;
  format: string;
  lang?: string;
  author?: string;
  description?: string;
  extra?: string;
}

function insertInfo(db: Db, o: InfoOpts): void {
  db.prepare(
    `INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, language_code, author,
       year_published, description, copyright, license_spdx, license_url, source_url, created_date, content_version)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, 1900, ?, 'Public domain', 'CC0-1.0', 'https://example.org/license', 'https://example.org/src', '2026-01-01T00:00:00Z', '1.0')`,
  ).run(uuidFor(o.abbr), o.type, o.abbr, o.name, o.format, o.lang ?? 'en', o.author ?? 'Test Author', o.description ?? `${o.name} fixture`);
}

export interface FixtureModule {
  type: string;
  abbr: string;
  name: string;
  file: string | null; // relative to DATA, null = registered but file missing
  lang?: string;
}

const BOOKS: Array<[string, string, string, number]> = [
  ['Genesis', 'Gen', 'OT', 50], ['Exodus', 'Exod', 'OT', 40], ['Leviticus', 'Lev', 'OT', 27], ['Numbers', 'Num', 'OT', 36],
  ['Deuteronomy', 'Deut', 'OT', 34], ['Joshua', 'Josh', 'OT', 24], ['Judges', 'Judg', 'OT', 21], ['Ruth', 'Ruth', 'OT', 4],
  ['1 Samuel', '1Sam', 'OT', 31], ['2 Samuel', '2Sam', 'OT', 24], ['1 Kings', '1Kgs', 'OT', 22], ['2 Kings', '2Kgs', 'OT', 25],
  ['1 Chronicles', '1Chr', 'OT', 29], ['2 Chronicles', '2Chr', 'OT', 36], ['Ezra', 'Ezra', 'OT', 10], ['Nehemiah', 'Neh', 'OT', 13],
  ['Esther', 'Esth', 'OT', 10], ['Job', 'Job', 'OT', 42], ['Psalms', 'Ps', 'OT', 150], ['Proverbs', 'Prov', 'OT', 31],
  ['Ecclesiastes', 'Eccl', 'OT', 12], ['Song of Solomon', 'Song', 'OT', 8], ['Isaiah', 'Isa', 'OT', 66], ['Jeremiah', 'Jer', 'OT', 52],
  ['Lamentations', 'Lam', 'OT', 5], ['Ezekiel', 'Ezek', 'OT', 48], ['Daniel', 'Dan', 'OT', 12], ['Hosea', 'Hos', 'OT', 14],
  ['Joel', 'Joel', 'OT', 3], ['Amos', 'Amos', 'OT', 9], ['Obadiah', 'Obad', 'OT', 1], ['Jonah', 'Jonah', 'OT', 4],
  ['Micah', 'Mic', 'OT', 7], ['Nahum', 'Nah', 'OT', 3], ['Habakkuk', 'Hab', 'OT', 3], ['Zephaniah', 'Zeph', 'OT', 3],
  ['Haggai', 'Hag', 'OT', 2], ['Zechariah', 'Zech', 'OT', 14], ['Malachi', 'Mal', 'OT', 4],
  ['Matthew', 'Matt', 'NT', 28], ['Mark', 'Mark', 'NT', 16], ['Luke', 'Luke', 'NT', 24], ['John', 'John', 'NT', 21],
  ['Acts', 'Acts', 'NT', 28], ['Romans', 'Rom', 'NT', 16], ['1 Corinthians', '1Cor', 'NT', 16], ['2 Corinthians', '2Cor', 'NT', 13],
  ['Galatians', 'Gal', 'NT', 6], ['Ephesians', 'Eph', 'NT', 6], ['Philippians', 'Phil', 'NT', 4], ['Colossians', 'Col', 'NT', 4],
  ['1 Thessalonians', '1Thess', 'NT', 5], ['2 Thessalonians', '2Thess', 'NT', 3], ['1 Timothy', '1Tim', 'NT', 6], ['2 Timothy', '2Tim', 'NT', 4],
  ['Titus', 'Titus', 'NT', 3], ['Philemon', 'Phlm', 'NT', 1], ['Hebrews', 'Heb', 'NT', 13], ['James', 'Jas', 'NT', 5],
  ['1 Peter', '1Pet', 'NT', 5], ['2 Peter', '2Pet', 'NT', 3], ['1 John', '1John', 'NT', 5], ['2 John', '2John', 'NT', 1],
  ['3 John', '3John', 'NT', 1], ['Jude', 'Jude', 'NT', 1], ['Revelation', 'Rev', 'NT', 22],
];

/** The module registry rows seeded into main.db (one per fixture module). */
export const MODULES: FixtureModule[] = [
  { type: 'bible', abbr: 'KJV', name: 'King James Version', file: 'modules/bible_kjv.db' },
  { type: 'bible', abbr: 'ASV', name: 'American Standard Version', file: 'modules/bible_asv.db' },
  { type: 'commentary', abbr: 'MHC', name: 'Matthew Henry Concise', file: 'modules/commentary_mhc.db' },
  { type: 'commentary', abbr: 'GONE', name: 'Missing Commentary', file: null },
  { type: 'dictionary', abbr: 'strongsgreek', name: "Strong's Greek", file: 'modules/dictionary_strongsgreek.db', lang: 'grc' },
  { type: 'dictionary', abbr: 'strongshebrew', name: "Strong's Hebrew", file: 'modules/dictionary_strongshebrew.db', lang: 'hbo' },
  { type: 'dictionary', abbr: 'WEBSTER', name: 'Webster Test Dictionary', file: 'modules/dictionary_webster.db' },
  { type: 'topical_index', abbr: 'NAVE', name: "Nave's Topical Bible", file: 'modules/topical_nave.db' },
  { type: 'cross_reference', abbr: 'TSK', name: 'Treasury of Scripture Knowledge', file: 'modules/xref_tsk.db' },
  { type: 'book', abbr: 'BOOK1', name: 'Test Book', file: 'modules/book_test.db' },
];

function buildMainDb(): void {
  const db = openRaw(MAIN_DB);
  db.exec(schemaSql('MainDatabase'));
  const insBook = db.prepare(
    `INSERT INTO bible_book (book_number, book_name, book_abbreviation, testament, chapter_count, verse_count) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  BOOKS.forEach(([name, abbr, testament, chapters], i) => insBook.run(i + 1, name, abbr, testament, chapters, chapters * 10));
  const insMod = db.prepare(
    `INSERT INTO module_metadata (module_uuid, module_type, module_name, abbreviation, version, language_code, installed_date, database_path, size_bytes)
     VALUES (?, ?, ?, ?, '1.0', ?, '2026-01-01T00:00:00Z', ?, 1000)`,
  );
  for (const m of MODULES) {
    insMod.run(uuidFor(m.abbr), m.type, m.name, m.abbr, m.lang ?? 'en', m.file ?? `modules/${m.abbr.toLowerCase()}_missing.db`);
  }
  db.close();
}

const v = (book: number, chapter: number, verse: number): number => book * 1_000_000 + chapter * 1000 + verse;
export const verseId = v;

function buildBible(file: string, abbr: string, name: string, verses: Array<[number, string, string | null, string | null]>, interlinear = false): void {
  const db = openRaw(join(DATA, file));
  db.exec(schemaSql('BibleTranslation'));
  insertInfo(db, { type: 'bible', abbr, name, format: 'bible-module' });
  const ins = db.prepare('INSERT INTO bible_verse (verse_id, text, formatting, word_count, metadata) VALUES (?, ?, ?, ?, ?)');
  for (const [id, text, formatting, metadata] of verses) ins.run(id, text, formatting, text.split(' ').length, metadata);
  db.exec(`CREATE VIRTUAL TABLE bible_verse_fts USING fts5(text);
    INSERT INTO bible_verse_fts (rowid, text) SELECT verse_id, text FROM bible_verse;`);
  if (interlinear) {
    const w = db.prepare(
      `INSERT INTO interlinear_word (verse_id, word_position_start, word_position_end, original_word, transliteration, strongs_number, morphology, lemma, gloss)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    w.run(v(43, 3, 16), 0, 0, 'Οὕτως', 'Houtōs', 'G3779', 'ADV', 'οὕτως', 'so');
    w.run(v(43, 3, 16), 1, 1, 'ἠγάπησεν', 'ēgapēsen', 'G25', 'V-AAI-3S', 'ἀγαπάω', 'loved');
    w.run(v(43, 3, 16), 2, 2, 'ὁ', 'ho', 'G3588', 'T-NSM', 'ὁ', 'the');
    w.run(v(43, 3, 17), 0, 0, 'ἀπέστειλεν', 'apesteilen', 'G649', 'V-AAI-3S', 'ἀποστέλλω', 'sent');
  }
  db.close();
}

function buildCommentary(): void {
  const db = openRaw(join(DATA, 'modules/commentary_mhc.db'));
  db.exec(schemaSql('Commentary'));
  insertInfo(db, { type: 'commentary', abbr: 'MHC', name: 'Matthew Henry Concise', format: 'commentary-module' });
  const ins = db.prepare(
    'INSERT INTO commentary_entry (verse_id_start, verse_id_end, entry_level, content, word_count, metadata) VALUES (?, ?, ?, ?, ?, NULL)',
  );
  ins.run(v(1, 1, 1), v(1, 1, 2), 'passage', '<p>In the beginning God created the heaven and the earth.</p>', 11);
  ins.run(v(43, 3, 14), v(43, 3, 15), 'passage', '<p>The brazen serpent lifted up.</p>', 5);
  ins.run(v(43, 3, 16), v(43, 3, 16), 'verse', '<p>For God so loved the world: the gospel in a verse.</p>', 11);
  ins.run(v(43, 3, 16), v(43, 3, 18), 'passage', '<p>Love, faith and life, a passage overview.</p>', 8);
  ins.run(v(43, 3, 20), v(43, 3, 20), 'verse', '<p>Light and darkness.</p>', 3);
  db.exec(`CREATE VIRTUAL TABLE commentary_entry_fts USING fts5(content);
    INSERT INTO commentary_entry_fts (rowid, content) SELECT entry_id, content FROM commentary_entry;`);
  db.close();
}

function buildDictionary(file: string, abbr: string, name: string, lang: string, entries: Array<[string, string, string, string]>, occurrences: Array<[string, number, string]>): void {
  const db = openRaw(join(DATA, file));
  db.exec(schemaSql('Dictionary'));
  insertInfo(db, { type: 'dictionary', abbr, name, format: 'dictionary-module', lang });
  const ins = db.prepare(
    `INSERT INTO dictionary_entry (entry_key, word, transliteration, pronunciation, part_of_speech, definition, etymology, related_words, metadata)
     VALUES (?, ?, ?, 'pron', 'noun', ?, ?, '["G26"]', NULL)`,
  );
  for (const [key, word, translit, def] of entries) ins.run(key, word, translit, def, `from ${key}`);
  const occ = db.prepare('INSERT INTO word_occurrence (entry_key, verse_id, bible_module_uuid, translation_word) VALUES (?, ?, ?, ?)');
  for (const [key, verse, word] of occurrences) occ.run(key, verse, uuidFor('KJV'), word);
  db.exec(`CREATE VIRTUAL TABLE dictionary_entry_fts USING fts5(word, definition);
    INSERT INTO dictionary_entry_fts (rowid, word, definition) SELECT entry_id, word, definition FROM dictionary_entry;`);
  db.close();
}

function buildTopical(): void {
  const db = openRaw(join(DATA, 'modules/topical_nave.db'));
  db.exec(schemaSql('TopicalIndex'));
  insertInfo(db, { type: 'topical_index', abbr: 'NAVE', name: "Nave's Topical Bible", format: 'topical-module' });
  const t = db.prepare('INSERT INTO topic (topic_id, parent_topic_id, name, description, sort_order) VALUES (?, ?, ?, ?, ?)');
  t.run(1, null, 'Love', 'Affection and devotion', 1);
  t.run(2, 1, 'Love of God', 'God loves the world', 1);
  t.run(3, 1, 'Love of neighbour', 'Love thy neighbour', 2);
  t.run(4, null, 'Light', 'Light and darkness', 2);
  const l = db.prepare(
    `INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end, link_type, sort_order, context) VALUES ('topic', ?, ?, ?, 'reference', ?, ?)`,
  );
  l.run(2, v(43, 3, 16), v(43, 3, 16), 1, 'God so loved');
  l.run(2, v(45, 5, 8), v(45, 5, 8), 2, 'while we were sinners');
  l.run(3, v(45, 13, 9), v(45, 13, 10), 1, null);
  l.run(4, v(43, 3, 19), v(43, 3, 20), 1, 'light came');
  db.exec(`CREATE VIRTUAL TABLE topic_fts USING fts5(name, description);
    INSERT INTO topic_fts (rowid, name, description) SELECT topic_id, name, description FROM topic;`);
  db.close();
}

function buildCrossRef(): void {
  const db = openRaw(join(DATA, 'modules/xref_tsk.db'));
  db.exec(schemaSql('CrossReference'));
  insertInfo(db, { type: 'cross_reference', abbr: 'TSK', name: 'Treasury of Scripture Knowledge', format: 'cross-reference-module' });
  const g = db.prepare('INSERT INTO cross_reference_group (group_id, verse_id_start, verse_id_end, phrase, sort_order) VALUES (?, ?, ?, ?, ?)');
  g.run(1, v(43, 3, 16), v(43, 3, 16), 'God so loved', 1);
  g.run(2, v(1, 1, 1), v(1, 1, 2), 'In the beginning', 1);
  g.run(3, v(45, 5, 8), v(45, 5, 8), 'commendeth his love', 1);
  const l = db.prepare(
    `INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end, link_type, sort_order, context) VALUES ('cross_reference_group', ?, ?, ?, 'cross_reference', ?, ?)`,
  );
  l.run(1, v(45, 5, 8), v(45, 5, 8), 1, 'love shown');
  l.run(1, v(62, 4, 9), v(62, 4, 10), 2, null);
  l.run(2, v(43, 1, 1), v(43, 1, 3), 1, 'the Word');
  l.run(3, v(43, 3, 16), v(43, 3, 16), 1, null);
  db.close();
}

function buildBook(): void {
  const db = openRaw(join(DATA, 'modules/book_test.db'));
  db.exec(schemaSql('Book'));
  insertInfo(db, { type: 'book', abbr: 'BOOK1', name: 'Test Book', format: 'book-module' });
  const s = db.prepare('INSERT INTO book_section (section_id, parent_section_id, section_number, sort_order, title, content, word_count) VALUES (?, ?, ?, ?, ?, ?, ?)');
  s.run(1, null, '1', 1, 'Chapter One', '<p>Opening.</p>', 1);
  s.run(2, 1, '1.1', 1, 'Section One', '<p>Details.</p>', 1);
  s.run(3, null, '2', 2, 'Chapter Two', '<p>More on love.</p>', 3);
  db.exec(`INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end, link_type, context)
      VALUES ('book_section', 2, ${v(43, 3, 16)}, ${v(43, 3, 16)}, 'reference', 'see John 3:16');
    CREATE VIRTUAL TABLE book_section_fts USING fts5(title, content);
    INSERT INTO book_section_fts (rowid, title, content) SELECT section_id, title, content FROM book_section;`);
  db.close();
}

function buildTagGraph(): void {
  const db = openRaw(join(DATA, 'tag_graph.db'));
  db.exec(schemaSql('TagGraph'));
  insertInfo(db, { type: 'tag_graph', abbr: 'TAGS', name: 'Test Tag Graph', format: 'tag-graph-module' });
  db.exec(`
    INSERT INTO person_role (id, name) VALUES ('patriarch', 'Patriarch');
    INSERT INTO person (id, name, tribe, nation, notes, sex, kind) VALUES
      ('abraham', 'Abraham', NULL, 'Hebrew', 'Father of many', 'male', 'individual'),
      ('isaac', 'Isaac', NULL, 'Hebrew', 'Son of promise', 'male', 'individual'),
      ('sarah', 'Sarah', NULL, 'Hebrew', NULL, 'female', 'individual');
    INSERT INTO person_alias (person_id, alias) VALUES ('abraham', 'Abram');
    INSERT INTO person_role_map (person_id, role_id) VALUES ('abraham', 'patriarch');
    INSERT INTO person_relationship (id, person_1_id, person_2_id, relationship_type, relationship_type_reciprocal, confidence, sort_order)
      VALUES ('r1', 'abraham', 'isaac', 'father', 'son', 'high', 1), ('r2', 'sarah', 'isaac', 'mother', 'son', 'high', 2);
    INSERT INTO place (id, name, modern_name, notes) VALUES ('canaan', 'Canaan', 'Israel', 'Promised land');
    INSERT INTO place_alias (place_id, alias) VALUES ('canaan', 'Land of Promise');
    INSERT INTO theme (id, name, notes) VALUES ('covenant', 'Covenant', 'Agreements with God');
    INSERT INTO association_type (id, name, reciprocal_name) VALUES ('dwelt', 'dwelt in', 'home of');
    INSERT INTO tag_association (id, entity_1_id, entity_1_category, entity_2_id, entity_2_category, association_type_id, strength, confidence)
      VALUES ('a1', 'abraham', 'people', 'canaan', 'places', 'dwelt', 0.9, 'high');
    INSERT INTO entity_topic_link (entity_id, entity_category, source_module, topic_id, match_type)
      VALUES ('abraham', 'people', 'NAVE', 2, 'exact');
    INSERT INTO entity_facet (facet_id, parent_entity_id, parent_entity_category, facet_label, facet_display_label, source_module, source_topic_id)
      VALUES (1, 'abraham', 'people', 'faith', 'Faith', 'NAVE', 2);
    INSERT INTO entity_facet_member (facet_id, member_entity_id, member_entity_category, source_topic_id, sort_order)
      VALUES (1, 'isaac', 'people', 2, 1);
    INSERT INTO entity_verse_link (source_type, source_id, verse_id_start, verse_id_end, link_type, sort_order)
      VALUES ('people', 'abraham', ${v(1, 12, 1)}, ${v(1, 12, 3)}, 'reference', 1), ('people', 'isaac', ${v(1, 21, 1)}, ${v(1, 21, 3)}, 'reference', 1),
             ('places', 'canaan', ${v(1, 12, 5)}, ${v(1, 12, 5)}, 'reference', 1);
    INSERT INTO lineage (id, name, kind, direction, verse_id_start, verse_id_end)
      VALUES ('l1', 'Abraham to Isaac', 'genealogy', 'descending', ${v(1, 21, 1)}, ${v(1, 21, 3)});
    INSERT INTO lineage_step (lineage_id, seq, person_id, verse_id) VALUES ('l1', 1, 'abraham', ${v(1, 21, 1)}), ('l1', 2, 'isaac', ${v(1, 21, 3)});
    INSERT INTO data_source (id, name, licence) VALUES ('src1', 'Test Source', 'CC0');
    INSERT INTO interpretive_case (id, title, text, person_ids) VALUES ('case1', 'A case', 'Some reading', '["abraham"]');
  `);
  db.close();
}

function buildUserDb(): void {
  const db = openRaw(join(DATA, 'users', 'user_golden.db'));
  db.exec(schemaSql('UserDatabase'));
  db.exec(`INSERT INTO user_cross_reference (user_xref_id, from_verse_id_start, from_verse_id_end, to_verse_id_start, to_verse_id_end, notes, created_date)
    VALUES (1, ${v(43, 3, 16)}, ${v(43, 3, 16)}, ${v(45, 5, 8)}, ${v(45, 5, 8)}, 'seeded note', '2026-01-01T00:00:00Z')`);
  db.close();
}

function buildTimeline(): void {
  const db = openRaw(join(DATA, 'timeline_ussher.db'));
  db.exec(schemaSql('Timeline'));
  insertInfo(db, { type: 'timeline', abbr: 'TL', name: 'Test Timeline', format: 'timeline-module' });
  db.exec(`
    INSERT INTO timeline_chronology VALUES ('ussher', 'Ussher', 'literal', NULL, 1, 0);
    INSERT INTO timeline_lane VALUES ('judah', 'Judah', NULL, 'judah', 0);
    INSERT INTO timeline_item (item_id, slug, kind, lane_id, title, reviewed_by) VALUES (1, 'a', 'reign', 'judah', 'A', NULL);
    INSERT INTO timeline_date (item_id, chronology_id, start_day, end_day, precision) VALUES (1, 'ussher', 1000, 2000, 'year');
    INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end, link_type) VALUES ('timeline_item', 1, 11001001, 11002000, 'primary_passage');
  `);
  db.close();
}

function buildQuiz(): void {
  const db = openRaw(join(DATA, 'quiz_test.db'));
  db.exec(schemaSql('Quiz'));
  insertInfo(db, { type: 'quiz', abbr: 'Q', name: 'Test Quiz', format: 'quiz-module' });
  const q = db.prepare(
    `INSERT INTO quiz_question (question_id, question_key, kind, answer_mode, difficulty, prompt, answer) VALUES (?, ?, 'recall', 'free_response', 1, ?, 'A')`,
  );
  const l = db.prepare(
    `INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end, link_type) VALUES ('quiz_question', ?, ?, ?, 'primary_passage')`,
  );
  q.run(1, 'q-john-3-16', 'Who so loved the world?');
  l.run(1, v(43, 3, 16), v(43, 3, 16));
  q.run(2, 'q-gen-1-1', 'In the beginning?');
  l.run(2, v(1, 1, 1), v(1, 1, 1));
  db.close();
}

const KJV_VERSES: Array<[number, string, string | null, string | null]> = [
  [v(1, 1, 1), 'In the beginning God created the heaven and the earth.', '{"block":{"paragraph_start":true,"heading":"The Creation"}}', null],
  [v(1, 1, 2), 'And the earth was without form, and void; and darkness was upon the face of the deep.', null, null],
  [v(1, 1, 3), 'And God said, Let there be light: and there was light.', null, '{"note":"fixture"}'],
  [v(43, 3, 16), 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.', '{"block":{"paragraph_start":true}}', null],
  [v(43, 3, 17), 'For God sent not his Son into the world to condemn the world; but that the world through him might be saved.', null, null],
  [v(43, 3, 18), 'He that believeth on him is not condemned: but he that believeth not is condemned already.', null, null],
  [v(45, 5, 8), 'But God commendeth his love toward us, in that, while we were yet sinners, Christ died for us.', null, null],
];

let built = false;
/** Build every fixture file (idempotent). Call from `beforeAll`. */
export function buildFixtures(): void {
  if (built) return;
  built = true;
  buildMainDb();
  buildBible('modules/bible_kjv.db', 'KJV', 'King James Version', KJV_VERSES, true);
  buildBible('modules/bible_asv.db', 'ASV', 'American Standard Version', [
    [v(1, 1, 1), 'In the beginning God created the heavens and the earth.', null, null],
    [v(43, 3, 16), 'For God so loved the world, that he gave his only begotten Son.', null, null],
  ]);
  buildCommentary();
  buildDictionary(
    'modules/dictionary_strongsgreek.db', 'strongsgreek', "Strong's Greek", 'grc',
    [
      ['00025', 'ἀγαπάω', 'agapaō', 'to love (in a social or moral sense)'],
      ['00026', 'ἀγάπη', 'agapē', 'love, affection, good will'],
      ['03779', 'οὕτως', 'houtōs', 'in this way, so'],
    ],
    [['00025', v(43, 3, 16), 'loved'], ['03779', v(43, 3, 16), 'so'], ['00025', v(45, 5, 8), 'love']],
  );
  buildDictionary(
    'modules/dictionary_strongshebrew.db', 'strongshebrew', "Strong's Hebrew", 'hbo',
    [['00157', 'אָהַב', 'ʼahab', 'to love'], ['00430', 'אֱלֹהִים', 'ʼelohiym', 'God, gods']],
    [['00430', v(1, 1, 1), 'God']],
  );
  buildDictionary(
    'modules/dictionary_webster.db', 'WEBSTER', 'Webster Test Dictionary', 'en',
    [['love', 'love', 'luv', 'A feeling of strong affection.'], ['light', 'light', 'lahyt', 'Electromagnetic radiation.'], ['loved', 'loved', 'luvd', 'Past tense of love.']],
    [],
  );
  buildTopical();
  buildCrossRef();
  buildBook();
  buildTagGraph();
  buildTimeline();
  buildQuiz();
  buildUserDb();
}

// ---- golden files -----------------------------------------------------------------------------------

function stableStringify(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]));
    }
    return v;
  };
  return `${JSON.stringify(sort(value), null, 1)}\n`;
}

/**
 * The golden file of one test file: `__golden__/<name>.json`, a map of case name to scrubbed reply.
 * Plain JSON files rather than vitest snapshots so the refactor diff is easy to read and the check
 * cannot silently rewrite itself: a missing case FAILS unless `UPDATE_GOLDEN=1` is set, which rewrites the file.
 */
export function goldenStore(testFile: string): {
  check(name: string, actual: unknown): void;
  flush(): void;
} {
  const file = join(dirname(testFile), '__golden__', `${basename(testFile).replace(/\.test\.ts$/, '')}.json`);
  const update = process.env.UPDATE_GOLDEN === '1';
  const expected: Record<string, unknown> = !update && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const seen: Record<string, unknown> = {};
  return {
    check(name, actual) {
      if (name in seen) throw new Error(`Duplicate golden case name: ${name}`);
      seen[name] = actual;
      if (update) return;
      if (!(name in expected)) throw new Error(`No golden recorded for "${name}" in ${file}. Run with UPDATE_GOLDEN=1 once to record it.`);
      expect(actual, name).toEqual(expected[name]);
    },
    flush() {
      if (!update) return;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, stableStringify(seen));
    },
  };
}

/**
 * `t(name, fn)` registers a test (an `it`) and `snap(value, hint?)` records its reply under
 * "<test name> > <hint>" (a repeated name gets " #2", " #3"...).
 */
export function cases(store: ReturnType<typeof goldenStore>): {
  t: (name: string, fn: () => Promise<void> | void) => void;
  snap: (value: unknown, hint?: string) => void;
} {
  let current = 'unnamed';
  const used = new Map<string, number>();
  return {
    t: (name, fn) =>
      it(name, async () => {
        current = name;
        await fn();
      }),
    snap: (value, hint) => {
      const base = hint ? `${current} > ${hint}` : current;
      const n = (used.get(base) ?? 0) + 1;
      used.set(base, n);
      store.check(n === 1 ? base : `${base} #${n}`, value);
    },
  };
}
