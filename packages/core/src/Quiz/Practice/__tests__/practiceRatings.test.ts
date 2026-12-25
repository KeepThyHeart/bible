/** Round 4: well-known verses (fame), no-blank ranges and the Fill in the blanks difficulty. */
import { describe, expect, it } from 'vitest';
import { join } from 'path';
import { QuizRepository } from '../../../Data/Repositories/QuizRepository';
import { loadSchemaSql } from '../../../Data/Schema/loadSchemaSql';
import { TestSqliteProvider } from '../../../__tests__/helpers/TestSqliteProvider';
import { mulberry32 } from '../../../Exercises/rng';
import { blankCandidates, makeBlanks } from '../activities';
import type { GenContext } from '../activities';
import { collectRatings, genericBook, packBook, withRatings } from '../book';
import { buildPackText } from '../packText';
import { PracticeService } from '../service';
import type { Difficulty, PackDef, PracticeBook } from '../types';
import { TEST_PACK, fakeBook, memoryPort } from './helpers';

const SCHEMA = join(__dirname, '..', '..', '..', '..', 'sql', 'schemas', 'initial', 'Quiz.sql');
const MODULE_INFO = `INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, license_spdx, metadata)
  VALUES (1, '00000000-0000-4000-8000-0000000000b2', 'quiz', 'QW', 'Ratings', 'quiz-module', 'CC-BY-SA-4.0', '{}');`;
const v = (c: number, n: number) => 45_000_000 + c * 1000 + n;

/** A ratings-only pack over book 45 (no passages), as the pack builder writes one. */
const RATINGS: PackDef = {
  id: 'kth.wellknown.test', books: [45], reviewStatus: 'unreviewed', passages: [],
  wellKnown: [{ verse: v(1, 7), fame: 5 }, { verse: v(1, 8), fame: 4 }, { verse: v(1, 9), fame: 4 }, { verse: v(1, 14), fame: 2 },
    { verse: v(3, 2), fame: 2 }, { verse: v(6, 4), fame: 3 }],
  noBlanks: [{ start: v(6, 1), end: v(6, 10) }],
};

function service(loadPacks: () => Promise<readonly PackDef[]>) {
  return new PracticeService({
    text: { getBook: async (_t, b) => fakeBook(b, b === 45 ? 16 : 3, b === 45 ? 20 : 12) },
    records: memoryPort(),
    device: { get: () => 'dev-1' },
    bookName: (b) => `Book${b}`,
    chapterCount: (b) => (b === 45 ? 16 : 3),
    loadPacks,
  });
}

function ctxFor(book: PracticeBook, difficulty: Difficulty, seed = 1): GenContext {
  const text = buildPackText(book, 'T', fakeBook(45, 16, 20));
  return { book, text, bookName: (b) => `Book${b}`, rng: mulberry32(seed), difficulty };
}

const ratedPack = () => withRatings(packBook(TEST_PACK, () => 'Romans'), collectRatings([RATINGS]));
const ids = (book: PracticeBook, d: Difficulty, passage: string, level: 0 | 1 | 2 = 2) =>
  blankCandidates(ctxFor(book, d), level, book.passages.find((p) => p.key === passage)!).map((c) => c.range.start);

describe('ratings in a quiz module', () => {
  it('reads practice_well_known and practice_no_blanks; a ratings-only pack loads without passages', () => {
    const p = new TestSqliteProvider(':memory:');
    p.exec(loadSchemaSql(SCHEMA));
    p.exec(`${MODULE_INFO}
      INSERT INTO practice_pack (pack_key, books, review_status) VALUES ('kth.wellknown.hebrews', '[58]', 'unreviewed');
      INSERT INTO practice_well_known (pack_key, verse_id, fame) VALUES ('kth.wellknown.hebrews', 58011001, 5), ('kth.wellknown.hebrews', 58004012, 5),
        ('kth.wellknown.hebrews', 58001013, 1);
      INSERT INTO practice_no_blanks (pack_key, verse_start, verse_end) VALUES ('kth.wellknown.hebrews', 58009002, 58009004);`);
    const [r] = new QuizRepository(p).getPracticePacks('en');
    expect(r).toMatchObject({ id: 'kth.wellknown.hebrews', books: [58], passages: [], noBlanks: [{ start: 58009002, end: 58009004 }] });
    expect(r!.wellKnown).toEqual([{ verse: 58001013, fame: 1 }, { verse: 58004012, fame: 5 }, { verse: 58011001, fame: 5 }]);
    expect(() => p.exec(`INSERT INTO practice_well_known (pack_key, verse_id, fame) VALUES ('kth.wellknown.hebrews', 58001001, 6)`)).toThrow();
    p.close();
  });

  it('a module without the rating tables (or with them empty) has no ratings', () => {
    const p = new TestSqliteProvider(':memory:');
    p.exec(loadSchemaSql(SCHEMA));
    p.exec(`${MODULE_INFO}
      INSERT INTO practice_pack (pack_key, books, review_status) VALUES ('kth.x', '[45]', 'approved');
      INSERT INTO practice_section (pack_key, section_key, sort_order, verse_start, verse_end) VALUES ('kth.x', 'a', 0, 45001001, 45001017);`);
    expect(new QuizRepository(p).getPracticePacks('en')[0]).not.toHaveProperty('wellKnown');
    p.exec('DROP TABLE practice_well_known; DROP TABLE practice_no_blanks;');
    const [r] = new QuizRepository(p).getPracticePacks('en');
    expect(r!.passages).toHaveLength(1);
    expect(r).not.toHaveProperty('noBlanks');
    p.close();
  });
});

describe('PracticeService: ratings combine by book', () => {
  for (const order of ['ratings first', 'passages first'] as const) {
    it(`a ratings-only pack never hides the passage pack (${order}); its ratings attach to it`, async () => {
      const defs = order === 'ratings first' ? [RATINGS, TEST_PACK] : [TEST_PACK, RATINGS];
      const svc = service(async () => defs);
      await svc.refreshPacks();
      const pb = svc.bookFor(45);
      expect(pb.id).toBe('kth.test');
      expect(pb.passages).toHaveLength(6);
      expect(pb.fame.get(v(1, 7))).toBe(5);
      expect(pb.noBlanks).toEqual([{ start: v(6, 1), end: v(6, 10) }]);
      expect((await svc.listBooks()).find((b) => b.book === 45)).toMatchObject({ id: 'kth.test', kind: 'pack', passages: 6 });
    });
  }

  it('ratings from several packs combine (first rating of a verse wins, ranges add up)', async () => {
    const own: PackDef = { ...TEST_PACK, wellKnown: [{ verse: v(1, 7), fame: 1 }, { verse: v(2, 3), fame: 4 }], noBlanks: [{ start: v(9, 1), end: v(9, 3) }] };
    const svc = service(async () => [own, RATINGS]);
    await svc.refreshPacks();
    const pb = svc.bookFor(45);
    expect(pb.fame.get(v(1, 7))).toBe(1);
    expect(pb.fame.get(v(2, 3))).toBe(4);
    expect(pb.fame.get(v(1, 8))).toBe(4);
    expect(pb.noBlanks).toHaveLength(2);
  });

  it('a ratings-only pack for a book without a passage pack: chapters as passages, the book\'s own id', async () => {
    const svc = service(async () => [RATINGS]);
    await svc.refreshPacks();
    const pb = svc.bookFor(45);
    expect(pb).toMatchObject({ id: 'book:45', kind: 'generic' });
    expect(pb.passages).toHaveLength(16);
    expect(pb.fame.size).toBe(6);
    const s = await svc.open({ book: 45, translation: 'T', activities: ['blanks'], difficulty: 'easy', seed: 4 });
    for (let k = 0; k < 20; k++) {
      const run = s.next();
      expect(run?.activity).toBe('blanks');
    }
  });

  it('open() passes the difficulty to the session (Easy blanks only fame 4-5 where there are some)', async () => {
    const svc = service(async () => [TEST_PACK, RATINGS]);
    const s = await svc.open({ book: 45, translation: 'T', activities: ['blanks'], levels: [2], selection: ['a'], difficulty: 'easy', seed: 9 });
    expect(s.difficulty).toBe('easy');
    const seen = new Set<number>();
    for (let k = 0; k < 40; k++) seen.add(s.next()!.item.verseIds[0]!);
    expect([...seen].every((id) => [v(1, 7), v(1, 8), v(1, 9)].includes(id))).toBe(true);
  });

  it('over the whole book, Easy favours the passages that have best-known verses', async () => {
    const svc = service(async () => [TEST_PACK, RATINGS]);
    const s = await svc.open({ book: 45, translation: 'T', activities: ['blanks'], levels: [2], difficulty: 'easy', seed: 21 });
    let famous = 0;
    for (let k = 0; k < 200; k++) if ((s.book.fame.get(s.next()!.item.verseIds[0]!) ?? 0) >= 4) famous++;
    expect(famous).toBeGreaterThan(80); // one passage of six has them: without the boost about a sixth (33)
  });
});

describe('Fill in the blanks difficulty', () => {
  it('Easy: fame 4-5 only; Medium: fame 2+ and key verses; Hard: any verse', () => {
    const pb = ratedPack();
    expect(ids(pb, 'easy', 'a').sort()).toEqual([v(1, 7), v(1, 8), v(1, 9)]);
    expect(ids(pb, 'medium', 'a').sort()).toEqual([v(1, 5), v(1, 7), v(1, 8), v(1, 9), v(1, 14)].sort());
    expect(ids(pb, 'hard', 'a')).toHaveLength(40);
  });

  it('steps to the next wider set when nothing qualifies', () => {
    const pb = ratedPack();
    // Passage b: no fame 4+ -> Medium (one fame-2 verse and the level-0 summary stand-in when there are no key verses).
    expect(ids(pb, 'easy', 'b', 2)).toEqual([v(3, 2)]);
    expect(ids(pb, 'easy', 'b', 0).sort()).toEqual([v(3, 1), v(3, 2)]);
    // Passage d: nothing rated or curated -> Hard (any verse).
    expect(ids(pb, 'easy', 'd')).toHaveLength(40);
  });

  it('a no-blank verse is never blanked unless it is rated', () => {
    const pb = ratedPack();
    const hard = ids(pb, 'hard', 'c');
    for (let n = 1; n <= 10; n++) expect(hard.includes(v(6, n))).toBe(n === 4);
    expect(ids(pb, 'medium', 'c')).toEqual([v(6, 4)]);
  });

  it('a book with no ratings works at every difficulty', () => {
    const plain = packBook(TEST_PACK, () => 'Romans');
    const generic = genericBook(45, 'Romans', 16);
    for (const book of [plain, generic]) {
      for (const d of ['easy', 'medium', 'hard'] as const) {
        for (const level of [0, 1, 2] as const) {
          const item = makeBlanks(ctxFor(book, d, 3), level, book.passages[0]!, new Set());
          expect(item).not.toBeNull();
        }
      }
    }
    // Without ratings, Medium keeps the curated verses (key verse at level 0, part summaries at level 1).
    expect(ids(plain, 'medium', 'a', 0)).toEqual([v(1, 5)]);
    expect(ids(plain, 'medium', 'a', 1).sort()).toEqual([v(1, 5), v(1, 2), v(1, 12), v(2, 4)].sort());
  });

  it('higher fame is preferred without always repeating the same few', () => {
    const pb = ratedPack();
    const passage = pb.passages[0]!;
    const counts = new Map<number, number>();
    const ctx = ctxFor(pb, 'medium', 11);
    const recent: string[] = [];
    for (let k = 0; k < 300; k++) {
      const item = makeBlanks(ctx, 2, passage, new Set(recent))!;
      counts.set(item.verseIds[0]!, (counts.get(item.verseIds[0]!) ?? 0) + 1);
      recent.push(item.key);
      if (recent.length > 2) recent.shift();
    }
    expect(counts.size).toBe(5);
    expect(counts.get(v(1, 7))!).toBeGreaterThan(counts.get(v(1, 14))!);
    // Recent verses are avoided: no verse twice in a row.
    const cands = new Map<number, number>();
    let last = -1;
    const ctx2 = ctxFor(pb, 'easy', 5);
    for (let k = 0; k < 50; k++) {
      const id = makeBlanks(ctx2, 2, passage, new Set(last < 0 ? [] : [`blanks:2:${last}`]))!.verseIds[0]!;
      expect(id).not.toBe(last);
      cands.set(id, 1);
      last = id;
    }
    expect(cands.size).toBe(3);
  });

  it('a short rated verse is blankable and keeps a word showing', () => {
    const verses = fakeBook(45, 16, 20).map((x) => (x.id === v(4, 1) ? { ...x, text: 'Jesus wept.' } : x));
    const book = withRatings(genericBook(45, 'Romans', 16), collectRatings([{ ...RATINGS, wellKnown: [{ verse: v(4, 1), fame: 5 }] }]));
    const text = buildPackText(book, 'T', verses);
    const item = makeBlanks({ book, text, bookName: () => 'Romans', rng: mulberry32(2), difficulty: 'easy' }, 2, book.passages[3]!, new Set())!;
    expect(item.verseIds).toEqual([v(4, 1)]);
    expect(item.answers).toHaveLength(1);
  });
});
