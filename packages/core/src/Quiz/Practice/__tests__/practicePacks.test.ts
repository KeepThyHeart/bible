import { describe, expect, it } from 'vitest';
import { join } from 'path';
import { QuizRepository } from '../../../Data/Repositories/QuizRepository';
import { loadSchemaSql } from '../../../Data/Schema/loadSchemaSql';
import { TestSqliteProvider } from '../../../__tests__/helpers/TestSqliteProvider';
import { PracticeService } from '../service';
import { packBook } from '../book';
import type { PackDef, PracticeRecordPort } from '../index';
import { TEST_PACK, fakeBook, memoryPort } from './helpers';

const SCHEMA = join(__dirname, '..', '..', '..', '..', 'sql', 'schemas', 'initial', 'Quiz.sql');

const MODULE_INFO = `INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, license_spdx, metadata)
  VALUES (1, '00000000-0000-4000-8000-0000000000b1', 'quiz', 'QZ', 'Test Quiz', 'quiz-module', 'CC-BY-SA-4.0', '{}');`;

function buildPackModule(): TestSqliteProvider {
  const p = new TestSqliteProvider(':memory:');
  p.exec(loadSchemaSql(SCHEMA));
  p.exec(`${MODULE_INFO}
    INSERT INTO practice_pack (pack_key, books, review_status, prefer, exclude) VALUES
      ('kth.romans', '[45]', 'approved', '[45001001]', '[45001002]'),
      ('kth.bad', '[]', 'approved', NULL, NULL);
    INSERT INTO practice_section (pack_key, section_key, sort_order, verse_start, verse_end) VALUES
      ('kth.romans', 'b', 2, 45003001, 45005021),
      ('kth.romans', 'a', 1, 45001001, 45002029);
    INSERT INTO practice_part (pack_key, section_key, part_key, sort_order, verse_start, verse_end) VALUES
      ('kth.romans', 'a', 'a2', 1, 45001008, 45001017),
      ('kth.romans', 'a', 'a1', 0, 45001001, 45001007);
    INSERT INTO practice_verse (pack_key, section_key, part_key, role, sort_order, verse_start, verse_end) VALUES
      ('kth.romans', 'a', '', 'summary', 0, 45001016, 45001016),
      ('kth.romans', 'a', '', 'key', 1, 45001017, 45001017),
      ('kth.romans', 'a', '', 'key', 0, 45001016, 45001016),
      ('kth.romans', 'a', 'a1', 'summary', 0, 45001001, 45001001);
    INSERT INTO practice_string (pack_key, lang, scope, key, text) VALUES
      ('kth.romans', 'en', 'pack', 'title', 'Romans'),
      ('kth.romans', 'pt', 'pack', 'title', 'Romanos'),
      ('kth.romans', 'en', 'section', 'a', 'The gospel of God'),
      ('kth.romans', 'pt', 'section', 'a', 'O evangelho de Deus'),
      ('kth.romans', 'en', 'section', 'b', 'Righteousness'),
      ('kth.romans', 'en', 'part', 'a/a1', 'Paul'),
      ('kth.romans', 'pt-BR', 'part', 'a/a1', 'Paulo');`);
  return p;
}

describe('QuizRepository.getPracticePacks', () => {
  it('reads passages, parts, summary and key verses, and titles', () => {
    const p = buildPackModule();
    const packs = new QuizRepository(p).getPracticePacks('en');
    expect(packs).toHaveLength(1); // 'kth.bad' has no books: skipped
    const r = packs[0]!;
    expect(r).toMatchObject({ id: 'kth.romans', title: 'Romans', books: [45], reviewStatus: 'approved', prefer: [45001001], exclude: [45001002] });
    expect(r.passages.map((s) => [s.key, s.title, s.start, s.end])).toEqual([
      ['a', 'The gospel of God', 45001001, 45002029],
      ['b', 'Righteousness', 45003001, 45005021],
    ]);
    const a = r.passages[0]!;
    expect(a.summary).toEqual({ start: 45001016, end: 45001016 });
    expect(a.keyVerses.map((k) => k.start)).toEqual([45001016, 45001017]);
    expect(a.parts.map((x) => [x.key, x.title, x.summary?.start])).toEqual([['a1', 'Paul', 45001001], ['a2', undefined, undefined]]);
    expect(r.passages[1]!.parts).toEqual([]);
    p.close();
  });

  it('titles only in the language or its base language: no fallback to English', () => {
    const p = buildPackModule();
    const r = new QuizRepository(p).getPracticePacks('pt-BR')[0]!;
    expect(r.title).toBe('Romanos'); // pt
    expect(r.passages[0]!.title).toBe('O evangelho de Deus'); // pt
    expect(r.passages[1]!.title).toBeUndefined(); // only en: verses stand in
    expect(r.passages[0]!.parts[0]!.title).toBe('Paulo'); // exact pt-BR
    const de = new QuizRepository(p).getPracticePacks('de')[0]!;
    expect(de.title).toBeUndefined();
    expect(de.passages.every((x) => !x.title)).toBe(true);
    expect(new QuizRepository(p).getPracticePacks('en-GB')[0]!.passages[0]!.title).toBe('The gospel of God');
    p.close();
  });

  it('a draft module without the part and verse tables still loads its passages', () => {
    const p = new TestSqliteProvider(':memory:');
    p.exec(`CREATE TABLE practice_pack (pack_key TEXT, books TEXT, review_status TEXT, prefer TEXT, exclude TEXT);
      CREATE TABLE practice_section (pack_key TEXT, section_key TEXT, sort_order INTEGER, verse_start INTEGER, verse_end INTEGER);
      CREATE TABLE practice_string (pack_key TEXT, lang TEXT, scope TEXT, key TEXT, text TEXT);
      INSERT INTO practice_pack VALUES ('kth.x', '[45]', 'unreviewed', NULL, NULL);
      INSERT INTO practice_section VALUES ('kth.x', 'a', 0, 45001001, 45001017);`);
    const r = new QuizRepository(p).getPracticePacks('en')[0]!;
    expect(r.passages).toEqual([{ key: 'a', start: 45001001, end: 45001017, keyVerses: [], parts: [] }]);
    p.close();
  });

  it('text first: a pack with no strings at all (no rows, or no practice_string table) loads, without titles', () => {
    for (const withTable of [true, false]) {
      const p = new TestSqliteProvider(':memory:');
      p.exec(loadSchemaSql(SCHEMA));
      p.exec(`${MODULE_INFO}
        INSERT INTO practice_pack (pack_key, books, review_status, prefer, exclude) VALUES ('kth.kings', '[11,12]', 'approved', NULL, NULL);
        INSERT INTO practice_section (pack_key, section_key, sort_order, verse_start, verse_end) VALUES
          ('kth.kings', 'a', 0, 11001001, 11002046), ('kth.kings', 'b', 1, 11003001, 11004034);
        INSERT INTO practice_part (pack_key, section_key, part_key, sort_order, verse_start, verse_end) VALUES
          ('kth.kings', 'a', 'a1', 0, 11001001, 11001053), ('kth.kings', 'a', 'a2', 1, 11002001, 11002046);
        INSERT INTO practice_verse (pack_key, section_key, part_key, role, sort_order, verse_start, verse_end) VALUES
          ('kth.kings', 'a', '', 'summary', 0, 11001039, 11001039), ('kth.kings', 'a', '', 'key', 0, 11002003, 11002003);
        ${withTable ? '' : 'DROP TABLE practice_string;'}`);
      const [r] = new QuizRepository(p).getPracticePacks('ru');
      expect(r).toBeDefined();
      expect(r!.title).toBeUndefined();
      expect(r!.passages.map((x) => x.key)).toEqual(['a', 'b']);
      expect(r!.passages.every((x) => x.title === undefined && x.parts.every((y) => y.title === undefined))).toBe(true);
      expect(r!.passages[0]!.summary).toEqual({ start: 11001039, end: 11001039 });
      // The practice book's title is the (localized) book names, never a pack string.
      expect(packBook(r!, (b) => (b === 11 ? '3 Царств' : '4 Царств')).title).toBe('3 Царств–4 Царств');
      p.close();
    }
  });

  it('returns [] for a module without practice tables (0.1.0)', () => {
    const p = new TestSqliteProvider(':memory:');
    p.exec('CREATE TABLE quiz_question (question_id INTEGER PRIMARY KEY)');
    expect(new QuizRepository(p).getPracticePacks('en')).toEqual([]);
    p.close();
  });
});

function service(port: PracticeRecordPort, loadPacks?: () => Promise<readonly PackDef[]>) {
  return new PracticeService({
    text: { getBook: async (_t, b) => (b === 45 ? fakeBook() : fakeBook(b, 3, 12)) },
    records: port,
    device: { get: () => 'dev-1' },
    bookName: (b) => (b === 45 ? 'Romans' : `Book${b}`),
    chapterCount: (b) => (b === 45 ? 16 : 3),
    ...(loadPacks ? { loadPacks } : {}),
  });
}

describe('PracticeService', () => {
  it('lists the 66 books; a pack covers its book', async () => {
    const svc = service(memoryPort(), async () => [TEST_PACK]);
    const books = await svc.listBooks();
    expect(books).toHaveLength(66);
    const romans = books.find((b) => b.book === 45)!;
    expect(romans).toMatchObject({ id: 'kth.test', kind: 'pack', passages: 6, complete: 0, started: 0 });
    expect(books.find((b) => b.book === 1)).toMatchObject({ id: 'book:1', kind: 'generic', passages: 3 });
  });

  it('passages: references, titles, stand-in verses and progress', async () => {
    const port = memoryPort();
    await port.put([{ collection: 'passed', key: 'kth.test|dev-9', value: { passages: { a: ['order', 'odd', 'blanks'], b: ['odd', 'junk'] } } }]);
    const svc = service(port, async () => [TEST_PACK]);
    const list = await svc.passages(45, 'T');
    expect(list[0]).toMatchObject({ key: 'a', ref: '1-2', title: 'Alpha', passed: ['order', 'odd', 'blanks'], complete: true });
    expect(list[0]!.text).toContain('w45x1x3x1');
    expect(list[1]).toMatchObject({ key: 'b', passed: ['odd'], complete: false });
    expect(list[5]!.title).toBeUndefined();
    const books = await svc.listBooks();
    expect(books.find((b) => b.book === 45)).toMatchObject({ complete: 1, started: 2 });
  });

  it('settings round-trip', async () => {
    const svc = service(memoryPort());
    expect((await svc.loadSettings()).auto).toBe(true);
    await svc.saveSettings({ book: 45, auto: false, activities: ['odd'], levels: [1, 2], selection: { 'kth.test': ['a'] }, difficulty: { 'kth.test': 'easy', 'book:2': 'bogus' as never } });
    expect(await service((svc as unknown as { opts: { records: PracticeRecordPort } }).opts.records).loadSettings())
      .toEqual({ book: 45, auto: false, activities: ['odd'], levels: [1, 2], selection: { 'kth.test': ['a'] }, difficulty: { 'kth.test': 'easy' } });
  });

  it('opens a book without a pack: chapters as passages, paragraphs as parts', async () => {
    const svc = service(memoryPort());
    const s = await svc.open({ book: 2, translation: 'T', seed: 3 });
    expect(s.book.passages.map((p) => p.key)).toEqual(['c1', 'c2', 'c3']);
    expect(s.book.passages[0]!.parts).toHaveLength(3); // 12 verses, a paragraph every 5
    expect(s.hasTitles).toBe(false);
    expect(s.next()).not.toBeNull();
  });

  it('refuses a book with no text', async () => {
    const svc = new PracticeService({
      text: { getBook: async () => [] }, records: memoryPort(), device: { get: () => 'd' },
      bookName: () => 'X', chapterCount: () => 3,
    });
    await expect(svc.open({ book: 2, translation: 'T' })).rejects.toThrow(/No text/);
  });
});
