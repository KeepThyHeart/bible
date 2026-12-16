import { describe, it, expect } from 'vitest';
import { BibleService, plainVerseTexts } from '../BibleService';
import { ServiceError } from '../../ServiceError';

const verse = (id: number, text: string) => ({
  verseId: id,
  text,
  textPlain: text.toUpperCase(),
  hasWordsOfChrist: () => false,
  getFootnotes: () => [],
  getSectionHeading: () => undefined,
  formattingData: undefined,
  metadata: undefined,
});

function repo(has = false) {
  const verses = new Map([[43003016, verse(43003016, 'For God so loved')], [43003017, verse(43003017, 'For God sent not')]]);
  return {
    getVerse: (id: number) => verses.get(id),
    getVerseTexts: (ids: number[]) => new Map(ids.filter((i) => verses.has(i)).map((i) => [i, verses.get(i)!])),
    getChapter: (b: number, c: number) => (b === 43 && c === 3 ? [...verses.values()] : []),
    hasInterlinearData: () => has,
    getCoveredBooks: () => [43],
  };
}

function svc(limits = {}) {
  const r = repo(true);
  const ctx = {
    modules: { repo: (_t: string, a: string) => (a === 'KJV' ? r : null), list: () => [], single: () => null, dictionary: () => null, books: () => null },
    limits,
    votd: { getToday: () => ({ book: 43, chapter: 3, verse: 16 }) },
    enrichment: () => null,
  } as never;
  return new BibleService(ctx);
}

describe('BibleService', () => {
  it('formats a chapter and flags interlinear data', () => {
    const c = svc().getChapter('KJV', 43, 3);
    expect(c.hasInterlinearData).toBe(true);
    expect(c.verses.map((v) => v.verse)).toEqual([16, 17]);
    expect(c.coveredBooks).toBeUndefined();
  });
  it('gives covered books for an empty chapter', () => {
    expect(svc().getChapter('KJV', 1, 1)).toMatchObject({ verses: [], coveredBooks: [43] });
  });
  it('maps a missing module and a missing verse to ServiceErrors', () => {
    expect(() => svc().getChapter('NOPE', 1, 1)).toThrow(expect.objectContaining({ code: 'module_not_found', message: 'Module not found: NOPE' }));
    expect(() => svc().getVerse('KJV', 43003099)).toThrow(expect.objectContaining({ code: 'not_found', message: 'Verse not found' }));
    expect(() => svc().getVerse('KJV', 1)).toThrow(ServiceError);
  });
  it('returns one verse in the web shape', () => {
    expect(svc().getVerse('KJV', 43003016)).toMatchObject({ verse_id: 43003016, book_number: 43, chapter: 3, verse: 16, text: 'For God so loved' });
  });
  it('batches verse texts keyed by id and enforces the cap', () => {
    const out = svc({ maxVerseBatch: 2 }).getVerseTexts('KJV', [43003016, 99]);
    expect(Object.keys(out.verses)).toEqual(['43003016']);
    expect(() => svc({ maxVerseBatch: 2 }).getVerseTexts('KJV', [1, 2, 3])).toThrow(/Maximum 2 verse IDs/);
    expect(() => svc().getVerseTexts('KJV', [])).toThrow(/non-empty/);
  });
  it('validates the book for topics and has none without enrichments', () => {
    expect(svc().getBookTopics(43)).toEqual({ topics: [] });
    expect(() => svc().getBookTopics(67)).toThrow(/Invalid book number/);
  });
  it('gives the verse of the day with the module it came from', () => {
    expect(svc().getVerseOfTheDay('KJV')).toMatchObject({ book: 43, chapter: 3, verse: 16, module: 'KJV', text: 'FOR GOD SO LOVED' });
    expect(() => svc().getVerseOfTheDay('NOPE')).toThrow(/Module not found/);
  });
  it('plainVerseTexts leaves unknown ids out', () => {
    expect(plainVerseTexts(repo() as never, [43003016, 5])).toEqual({ 43003016: 'FOR GOD SO LOVED' });
  });
});
