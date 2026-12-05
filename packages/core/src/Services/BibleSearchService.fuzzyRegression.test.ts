/**
 * Regression suite for approximate ("fuzzy") keyword search against the real
 * KJV module (task 0248). Each row pins what a query must and must not return,
 * so a loosened gate that brings back unrelated verses fails here by name.
 *
 * Runs with the desktop defaults: { modules: ['kjv'], maxResults: 200 }, with
 * autoFuzzy on. Skipped when module data is not installed.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { BibleSearchService } from './BibleSearchService';
import { KJVTestHelper } from '../__tests__/helpers/KJVTestHelper';
import { Book, VerseIdHelper } from '../Data/Core/Types';
import type { SearchResult } from '../types/search';

const KJV_AVAILABLE = KJVTestHelper.isAvailable();

const v = (book: number, chapter: number, verse: number) => VerseIdHelper.calculate(book, chapter, verse);
const strip = (s: string) => s.replace(/<[^>]*>/g, '');
const refOf = (verseId: number) => {
  const p = VerseIdHelper.parse(verseId);
  return `${p.bookNumber}:${p.chapter}:${p.verse}`;
};

interface Case {
  query: string;
  exact?: number[];          // present as exact rows
  fuzzy?: number[];          // present as fuzzy rows
  absent?: number[];         // must not appear at all
  maxFuzzy?: number;         // cap on the number of fuzzy rows
  maxExact?: number;
  first?: number;            // must be the first row
  allFuzzy?: boolean;        // zero exact rows, at least one fuzzy
  empty?: boolean;
  fuzzyContains?: string;    // every fuzzy row's plain text contains this
}

describe.skipIf(!KJV_AVAILABLE)('BibleSearchService fuzzy search regression (real KJV)', () => {
  let service: BibleSearchService;

  beforeAll(() => {
    KJVTestHelper.initialize();
    service = new BibleSearchService(
      new Map([['kjv', KJVTestHelper.getKJVRepository()]]),
      KJVTestHelper.getBibleBookRepository(),
    );
  });
  afterAll(() => KJVTestHelper.cleanup());

  const run = (query: string, extra: Record<string, unknown> = {}) =>
    service.search(query, { modules: ['kjv'], maxResults: 200, ...extra });

  const check = (c: Case, results: SearchResult[]) => {
    const q = `query "${c.query}"`;
    const exact = results.filter(r => r.type !== 'fuzzy');
    const fuzzy = results.filter(r => r.type === 'fuzzy');
    const ids = (rs: SearchResult[]) => rs.map(r => r.verseId);
    const summary = `${q}: ${exact.length} exact, ${fuzzy.length} fuzzy`;

    if (c.empty) expect(results.length, summary).toBe(0);
    if (c.first !== undefined) expect(results[0]?.verseId, `${q} first row`).toBe(c.first);
    for (const id of c.exact ?? []) expect(ids(exact), `${q} should have exact ${refOf(id)}`).toContain(id);
    for (const id of c.fuzzy ?? []) expect(ids(fuzzy), `${q} should have fuzzy ${refOf(id)}`).toContain(id);
    for (const id of c.absent ?? []) expect(ids(results), `${q} must not contain ${refOf(id)}`).not.toContain(id);
    if (c.maxFuzzy !== undefined) expect(fuzzy.length, `${summary} (cap ${c.maxFuzzy})`).toBeLessThanOrEqual(c.maxFuzzy);
    if (c.maxExact !== undefined) expect(exact.length, summary).toBeLessThanOrEqual(c.maxExact);
    if (c.allFuzzy) {
      expect(exact.length, `${q} should have no exact rows`).toBe(0);
      expect(fuzzy.length, `${q} should have fuzzy rows`).toBeGreaterThan(0);
    }
    if (c.fuzzyContains) {
      for (const r of fuzzy) {
        expect(strip(r.text).toLowerCase(), `${q} fuzzy row ${r.reference}`).toContain(c.fuzzyContains);
      }
    }
  };

  describe('a few exact hits: only verses matching most of the words are added', () => {
    const cases: Case[] = [
      { query: 'love your enemies', exact: [v(Book.Matthew, 5, 44)], absent: [v(1, 3, 5), v(1, 9, 2)], maxFuzzy: 5 },
      {
        query: 'God so loved the world', first: v(Book.John, 3, 16), exact: [v(Book.John, 3, 16)],
        fuzzy: [v(Book.FirstJohn, 4, 9)], absent: [v(1, 1, 1), v(1, 1, 2)], maxFuzzy: 30,
      },
      { query: 'the Lord is my shepherd', exact: [v(Book.Psalms, 23, 1)], absent: [v(1, 1, 1)], fuzzyContains: 'shepherd' },
      { query: 'blessed are the meek', exact: [v(Book.Matthew, 5, 5)], maxFuzzy: 0 },
      { query: 'fruit of the spirit', exact: [v(Book.Galatians, 5, 22)], maxFuzzy: 0 },
      { query: 'wages of sin', exact: [v(Book.Romans, 6, 23)], maxFuzzy: 0 },
      { query: 'Jesus wept', exact: [v(Book.John, 11, 35)], maxFuzzy: 0 },
      { query: 'born again', exact: [v(Book.John, 3, 3)], maxFuzzy: 0 },
      { query: 'Saviour of the world', exact: [v(Book.John, 4, 42)], maxFuzzy: 0 },
      { query: 'faith without works', exact: [v(Book.James, 2, 20)], fuzzy: [v(Book.Romans, 3, 28)], absent: [v(1, 1, 2)] },
      { query: 'pray without ceasing', exact: [v(Book.FirstThessalonians, 5, 17)], fuzzy: [v(Book.Acts, 12, 5)], absent: [v(1, 1, 2)] },
      { query: 'seventy times seven', exact: [v(Book.Matthew, 18, 22)], absent: [v(1, 5, 12)] },
      { query: 'be still and know', exact: [v(Book.Psalms, 46, 10)], absent: [v(Book.Ecclesiastes, 12, 9)] },
      { query: 'faith hope charity', exact: [v(Book.FirstCorinthians, 13, 13)], absent: [v(Book.Numbers, 12, 7)] },
    ];
    it.each(cases.map(c => [c.query, c] as const))('%s', async (_q, c) => {
      check(c, await run(c.query));
    });
  });

  describe('misspellings are corrected to a real word (all rows fuzzy)', () => {
    const cases: Case[] = [
      { query: 'rightousness', allFuzzy: true, fuzzy: [v(1, 15, 6)] },
      { query: 'beleive', allFuzzy: true, fuzzy: [v(Book.Exodus, 4, 5)] },
      { query: 'Nebuchadnezar', allFuzzy: true, fuzzy: [v(Book.SecondKings, 24, 1)] },
      { query: 'Melchisedek', allFuzzy: true, fuzzy: [v(Book.Hebrews, 7, 1)] },
      { query: 'armor of God', allFuzzy: true, fuzzy: [v(Book.Ephesians, 6, 11)] },
      { query: 'honor thy father', allFuzzy: true, fuzzy: [v(Book.Exodus, 20, 12)] },
      { query: 'love thy neighbor', allFuzzy: true, fuzzy: [v(Book.Leviticus, 19, 18), v(Book.Matthew, 22, 39)] },
    ];
    it.each(cases.map(c => [c.query, c] as const))('%s', async (_q, c) => {
      check(c, await run(c.query));
    });

    it('rightous judgement finds verses holding righteous and judgment', async () => {
      const results = await run('rightous judgement');
      expect(results.length, 'query "rightous judgement"').toBeGreaterThan(0);
      expect(results.every(r => r.type === 'fuzzy'), 'query "rightous judgement": all fuzzy').toBe(true);
      const withBoth = results.filter(r => {
        const t = strip(r.text).toLowerCase();
        return t.includes('righteous') && t.includes('judgment');
      });
      expect(withBoth.length, 'query "rightous judgement": rows with righteous + judgment').toBeGreaterThan(0);
    });
  });

  describe('~word explicit fuzzy', () => {
    it('~sheperd finds shepherd verses, not "shewed"', async () => {
      const results = await run('~sheperd');
      const ids = results.map(r => r.verseId);
      expect(results.length, 'query "~sheperd"').toBeGreaterThan(0);
      expect(ids, 'query "~sheperd" must not contain Gen 19:19').not.toContain(v(1, 19, 19));
      const shepherdRows = results.filter(r => strip(r.text).toLowerCase().includes('shepherd'));
      expect(shepherdRows.length, 'query "~sheperd": rows containing shepherd').toBeGreaterThan(0);
    });
  });

  describe('stemming still finds the exact word', () => {
    it.each(['forgivness', 'repentence'])('%s has at least one exact result', async (q) => {
      const results = await run(q);
      expect(results.filter(r => r.type !== 'fuzzy').length, `query "${q}"`).toBeGreaterThanOrEqual(1);
    });
  });

  describe('known words that never co-occur stay empty', () => {
    it.each(['prodigal son', 'shepherd psalm'])('%s', async (q) => {
      check({ query: q, empty: true }, await run(q));
    });
  });

  describe('autoFuzzy: false', () => {
    it('rightousness returns nothing', async () => {
      const results = await run('rightousness', { autoFuzzy: false });
      expect(results.length, 'query "rightousness" with autoFuzzy false').toBe(0);
    });
  });
  describe('review follow-ups', () => {
    it("an apostrophe word is not 'corrected': lord's suppr finds 1 Cor 11:20", async () => {
      const results = await run("lord's suppr");
      const ids = results.map(r => r.verseId);
      expect(ids, 'query "lord\'s suppr"').toContain(VerseIdHelper.calculate(Book.FirstCorinthians, 11, 20));
      // (Mark 6:21 "his lords" can still come back: the index tokenizes "lord's" as "lord" + "s"
      // for every search, exact or not. The point here is that "lord's" itself is not replaced.)
      expect(results[0]?.verseId, 'query "lord\'s suppr": 1 Cor 11:20 first').toBe(VerseIdHelper.calculate(Book.FirstCorinthians, 11, 20));
    });

    it('corrected full matches rank ahead of partial-coverage rows (beleive on the Lord Jesus)', async () => {
      const results = await run('beleive on the Lord Jesus');
      expect(results.length).toBeGreaterThan(0);
      const coverage = results.map(r => r.termCoverage ?? 0);
      const firstPartial = coverage.findIndex(c => c < 1);
      if (firstPartial >= 0) {
        expect(coverage.slice(firstPartial).every(c => c < 1), 'full matches must all come first').toBe(true);
      }
      expect(results[0].verseId, 'Acts 16:31 is a full match').toBeDefined();
      expect(results.slice(0, firstPartial < 0 ? results.length : firstPartial).map(r => r.verseId))
        .toContain(VerseIdHelper.calculate(Book.Acts, 16, 31));
    });
  });
});
