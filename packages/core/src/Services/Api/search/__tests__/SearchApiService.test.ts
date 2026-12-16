import { describe, it, expect } from 'vitest';
import { SearchApiService, type SearchHost } from '../SearchApiService';
import { ServiceError } from '../../ServiceError';

// verse ids: book * 1_000_000 + chapter * 1000 + verse
const v = (b: number, c: number, n: number) => b * 1_000_000 + c * 1000 + n;

function row(verseId: number, type: string, module = 'KJV') {
  return { verseId, reference: `r${verseId}`, text: 't', score: 1, module, type };
}

function makeHost(over: { rows?: ReturnType<typeof row>[]; calls?: unknown[]; noService?: boolean } = {}): SearchHost {
  const rows = over.rows ?? [];
  const svc = {
    parseQuery: (q: string) => (q.startsWith('/') ? { searchType: 'regex' }
      : q.startsWith('~') ? { searchType: 'verse-proximity', verseProximity: { terms: q.slice(1).split(','), distance: 3 } }
      : { searchType: 'simple' }),
    setWordFamilyService: () => {},
    search: async (q: string, opts: unknown) => { over.calls?.push([q, opts]); return rows; },
  };
  const repo = { searchByStrongsNumber: (variants: string[]) => (variants.length ? [v(43, 3, 16), v(1, 1, 1), v(43, 1, 1)] : []) };
  return {
    searchService: () => (over.noService ? null : (svc as never)),
    wordFamily: () => ({
      getWordFamily: (n: string) => ({
        primary: { strongsNumber: n, word: 'w', transliteration: 't', gloss: 'g', relationship: 'self' },
        members: [
          { strongsNumber: n, word: 'w', gloss: 'g', relationship: 'self' },
          { strongsNumber: 'G26', gloss: 'love', relationship: 'child' },
        ],
      }),
      getRelatedNumbers: () => ['G26'],
    } as never),
    countingBible: () => 'KJV',
    bibleRepo: () => repo as never,
  };
}

describe('SearchApiService.keywordSearch', () => {
  it('pages, counts the whole set per book and skips fuzzy rows', async () => {
    const rows = [row(v(1, 1, 1), 'exact'), row(v(1, 1, 2), 'stem'), row(v(2, 1, 1), 'fuzzy'), row(v(43, 3, 16), 'exact')];
    const calls: unknown[] = [];
    const out = await new SearchApiService(makeHost({ rows, calls })).keywordSearch('love', ['KJV'], { pageSize: 2 });
    expect(out.total).toBe(2);
    expect(out.totalAvailable).toBe(4);
    expect(out.bookCounts).toEqual({ 1: 2, 43: 1 });
    expect(out.results[0]).toEqual({ verseId: v(1, 1, 1), reference: `r${v(1, 1, 1)}`, text: 't', snippet: '', score: 1, module: 'KJV', type: 'exact' });
    expect(calls[0]).toEqual(['love', { modules: ['KJV'], maxResults: 5000, allowRegex: false }]);
  });

  it('falls back to the default page for garbage and caps at the ceiling', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => row(v(1, 1, i + 1), 'exact'));
    const svc = new SearchApiService(makeHost({ rows }), { maxKeyword: 55, maxStrongs: 5 });
    expect((await svc.keywordSearch('x', [], { pageSize: Number.NaN })).total).toBe(50);
    expect((await svc.keywordSearch('x', [], { pageSize: -3 })).total).toBe(50);
    expect((await svc.keywordSearch('x', [], { pageSize: 99999 })).total).toBe(55);
  });

  it('passes no module filter when none are named', async () => {
    const calls: unknown[] = [];
    await new SearchApiService(makeHost({ calls })).keywordSearch('x', []);
    expect((calls[0] as [string, { modules?: string[] }])[1].modules).toBeUndefined();
  });

  it('applies the filter before counting', async () => {
    const rows = [row(v(1, 1, 1), 'exact'), row(v(2, 1, 1), 'exact')];
    const out = await new SearchApiService(makeHost({ rows })).keywordSearch('x', [], { filter: async (r) => r.slice(1) });
    expect(out.totalAvailable).toBe(1);
    expect(out.bookCounts).toEqual({ 2: 1 });
  });

  it('rejects regex and wide verse-proximity queries as invalid_input', async () => {
    const svc = new SearchApiService(makeHost());
    await expect(svc.keywordSearch('/a+/', [])).rejects.toMatchObject({ code: 'invalid_input', message: 'Pattern (regular expression) search is not available here' });
    await expect(svc.keywordSearch('~a,b,c,d,e,f,g', [])).rejects.toBeInstanceOf(ServiceError);
    expect(svc.rejectedReason('~a,b')).toBeNull();
    expect(svc.rejectedReason('/x/')).toContain('Pattern');
  });

  it('is unavailable without a search service', async () => {
    await expect(new SearchApiService(makeHost({ noService: true })).keywordSearch('x', [])).rejects.toMatchObject({ code: 'unavailable', message: 'Search not available' });
  });
});

describe('SearchApiService.strongsSearch', () => {
  it('shapes entry, family, grouped counts and the uncapped total', async () => {
    const rows = [row(v(43, 3, 16), 'exact')];
    const calls: unknown[] = [];
    const out = await new SearchApiService(makeHost({ rows, calls })).strongsSearch('G25', { includeRelated: true, maxResults: 10 });
    expect(out.entry).toEqual({ strongsNumber: 'G25', word: 'w', transliteration: 't', gloss: 'g' });
    expect(out.wordFamily).toEqual([{ strongsNumber: 'G26', word: '', transliteration: '', gloss: 'love', relationship: 'child' }]);
    expect(out.groupedCounts).toEqual({ G25: 3, G26: 3 });
    expect(out.total).toBe(1);
    expect(out.totalAvailable).toBe(6); // two numbers x 3 verses
    expect(calls[0]).toEqual(['G25', { modules: undefined, maxResults: 10, includeRelatedWords: true }]);
  });

  it('counts only the scoped book and passes the range', async () => {
    const calls: unknown[] = [];
    const out = await new SearchApiService(makeHost({ calls })).strongsSearch('G25', { scope: 43 });
    expect(out.totalAvailable).toBe(2);
    expect((calls[0] as [string, { range: unknown; maxResults: number }])[1]).toMatchObject({ range: { startBook: 43, endBook: 43 }, maxResults: 100 });
  });

  it('validates the number and scope', async () => {
    const svc = new SearchApiService(makeHost());
    await expect(svc.strongsSearch('zzz')).rejects.toMatchObject({ code: 'invalid_input', message: "Invalid Strong's number: zzz" });
    await expect(svc.strongsSearch('G25', { scope: 1.5 })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(svc.strongsSearch('G25', { scope: 67 })).rejects.toBeInstanceOf(ServiceError);
  });

  it('never reports fewer occurrences than it returned', async () => {
    const rows = Array.from({ length: 9 }, (_, i) => row(v(1, 1, i + 1), 'exact'));
    expect((await new SearchApiService(makeHost({ rows })).strongsSearch('G25')).totalAvailable).toBe(9);
  });
});
