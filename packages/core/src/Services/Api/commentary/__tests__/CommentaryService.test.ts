import { describe, it, expect, expectTypeOf } from 'vitest';
import { CommentaryService } from '../CommentaryService';
import { ServiceError } from '../../ServiceError';
import { WEB_LIMITS, type ServiceContext, type ServiceLimits } from '../../ServiceContext';
import type { Remote } from '../../types';
import type { ICommentaryDataProvider } from '../../../../Providers/interfaces';
import { cleanContent, createSnippet, highlightSearchTerms, formatVerseReference, expandChapterOverview } from '../text';

const v = (b: number, c: number, n: number) => b * 1000000 + c * 1000 + n;
type E = { entryId: number; verseIdStart: number; verseIdEnd?: number; entryLevel: string; content: string; wordCount?: number };

function fakeRepo(entries: E[], metadata: Record<string, unknown> = {}, info = true) {
  const inRange = (e: E, a: number, b: number) => e.verseIdStart <= b && (e.verseIdEnd ?? e.verseIdStart) >= a;
  return {
    getModuleInfo: () => (info ? { abbreviation: 'X', fullName: 'Full X', languageCode: 'en', metadata } : undefined),
    getEntriesForRange: (a: number, b: number) => entries.filter((e) => inRange(e, a, b)),
    getEntriesForVerse: (id: number) => entries.filter((e) => inRange(e, id, id)),
    getEntrySummariesForRange: (a: number, b: number) => entries.filter((e) => inRange(e, a, b)),
    getAllEntrySummaries: () => entries,
    getNextVerseWithContent: (id: number) => entries.map((e) => e.verseIdStart).sort((a, b) => a - b).find((s) => s > id),
    getPreviousVerseWithContent: (id: number) => entries.map((e) => e.verseIdStart).sort((a, b) => b - a).find((s) => s < id),
    searchEntries: (q: string, o?: { limit?: number }) =>
      entries.filter((e) => e.content.includes(q)).slice(0, o?.limit ?? 100),
  };
}

const row = (abbr: string) => ({ abbreviation: abbr, moduleName: `${abbr} name`, getAbbreviation: () => abbr });

const john316: E = { entryId: 1, verseIdStart: v(43, 3, 16), entryLevel: 'verse', content: '<p>Verse 16</p><p>God so loved</p>', wordCount: 3 };
const john3section: E = { entryId: 2, verseIdStart: v(43, 3, 14), verseIdEnd: v(43, 3, 18), entryLevel: 'passage', content: 'Section', wordCount: 5 };

function ctx(over: { limits?: ServiceLimits; hidden?: string[]; repos?: Record<string, ReturnType<typeof fakeRepo> | null>; rows?: string[] } = {}): ServiceContext {
  const repos = over.repos ?? { AAA: fakeRepo([john316, john3section], { content_format: 'html' }), BBB: fakeRepo([john3section]) };
  return {
    modules: {
      list: () => (over.rows ?? Object.keys(repos)).map(row) as never,
      repo: (_t: string, a: string) => (repos[a] ?? null) as never,
      single: () => null,
      dictionary: () => null,
      books: () => ({}) as never,
    },
    visibility: over.hidden ? { isVisible: (_t, a) => !over.hidden!.includes(a) } : undefined,
    limits: over.limits ?? {},
    votd: {} as never,
  } as ServiceContext;
}

describe('CommentaryService (web shape)', () => {
  it('cleans entries and reports content_format', () => {
    const data = new CommentaryService(ctx()).getCommentary('AAA', 43, 3);
    expect(data.content_format).toBe('html');
    expect(data.entries.find((e) => e.entry_id === 2)).toEqual({
      entry_id: 2, verse_id_start: v(43, 3, 14), verse_id_end: v(43, 3, 18), entry_level: 'passage', content: 'Section', word_count: 5,
    });
    expect(data.entries.find((e) => e.entry_id === 1)?.content).toBe('God so loved');
  });

  it('throws module_not_found for an unknown module', () => {
    const svc = new CommentaryService(ctx());
    expect(() => svc.getCommentary('NOPE', 43, 3)).toThrowError(ServiceError);
    try { svc.getCommentary('NOPE', 43, 3); } catch (e) {
      expect((e as ServiceError).code).toBe('module_not_found');
      expect((e as Error).message).toBe('Commentary not found: NOPE');
    }
  });

  it('getVerseEntries returns the entries touching one verse', () => {
    const data = new CommentaryService(ctx()).getVerseEntries('AAA', v(43, 3, 16));
    expect(data.entries.map((e) => e.entry_id)).toEqual([1, 2]);
  });

  it('getAllCommentary narrows by module, drops unknown names, and caps at the limit', () => {
    const svc = new CommentaryService(ctx({ limits: { maxCommentaryModules: 1 } }));
    expect(Object.keys(svc.getAllCommentary(43, 3).modules)).toEqual(['AAA']);
    const open = new CommentaryService(ctx());
    expect(Object.keys(open.getAllCommentary(43, 3, ['BBB', 'ZZZ']).modules)).toEqual(['BBB']);
    expect(open.getAllCommentary(43, 3, [])).toEqual({ modules: {} });
  });

  it('hides modules the visibility rule rejects from lists', () => {
    const svc = new CommentaryService(ctx({ hidden: ['AAA'] }));
    expect(Object.keys(svc.getAllCommentary(43, 3).modules)).toEqual(['BBB']);
    expect(Object.keys(svc.getAvailability(43, 3))).toEqual(['BBB']);
  });

  it('getAvailability marks verse and chapter content, and missing repos as false', () => {
    const svc = new CommentaryService(ctx({ repos: { AAA: fakeRepo([john316]), GONE: null } }));
    expect(svc.getAvailability(43, 3, 16)).toEqual({
      AAA: { hasVerse: true, hasChapter: true },
      GONE: { hasVerse: false, hasChapter: false },
    });
    expect(svc.getAvailability(43, 3).AAA.hasVerse).toBe(false);
  });

  it('getHomeData sorts modules into verse / passage / chapter buckets', () => {
    const svc = new CommentaryService(ctx({ repos: {
      AAA: fakeRepo([john316]),
      BBB: fakeRepo([john3section]),
      CCC: fakeRepo([{ entryId: 9, verseIdStart: v(43, 3, 1), entryLevel: 'verse', content: 'x', wordCount: 2 }]),
    } }));
    const home = svc.getHomeData(43, 3, 16);
    expect(home.verseModules).toEqual([{ moduleAbbr: 'AAA', moduleName: 'AAA name', wordCount: 3 }]);
    expect(home.passageModules).toEqual([{ moduleAbbr: 'BBB', moduleName: 'BBB name', wordCount: 5 }]);
    expect(home.chapterModules).toEqual([{ moduleAbbr: 'CCC', moduleName: 'CCC name', wordCount: 2 }]);
  });

  it('getModuleInfo is null for unknown or info-less modules; requireModuleInfo throws', () => {
    const svc = new CommentaryService(ctx({ repos: { AAA: fakeRepo([]), NOINFO: fakeRepo([], {}, false) } }));
    expect(svc.getModuleInfo('AAA')?.fullName).toBe('Full X');
    expect(svc.getModuleInfo('NOPE')).toBeNull();
    expect(svc.getModuleInfo('NOINFO')).toBeNull();
    expect(() => svc.requireModuleInfo('NOINFO')).toThrowError('Module info not found: NOINFO');
  });

  it('chapter overview: compact wire form and its expansion agree', () => {
    const svc = new CommentaryService(ctx());
    const wire = svc.chapterOverviewCompact(43, 3);
    expect(wire.modules).toEqual([['AAA', 'AAA name'], ['BBB', 'BBB name']]);
    expect(wire.entries[0]).toEqual([0, 16, 16, 'v', 3]);
    expect(svc.getChapterOverview(43, 3)).toEqual(expandChapterOverview(wire));
    expect(svc.getChapterOverview(43, 3).entries[0]).toEqual({ moduleIdx: 0, startVerse: 16, endVerse: 16, level: 'v', wordCount: 3 });
  });

  it('chapterVerses expands ranges and sorts', () => {
    expect(new CommentaryService(ctx()).chapterVerses('AAA', 43, 3)).toEqual([14, 15, 16, 17, 18]);
  });
});

describe('CommentaryService (desktop primitives)', () => {
  it('returns raw entries without cleaning or capping', () => {
    const svc = new CommentaryService(ctx({ limits: WEB_LIMITS }));
    const raw = svc.entriesForVerse('AAA', v(43, 3, 16));
    expect(raw[0].content).toBe('<p>Verse 16</p><p>God so loved</p>');
  });
  it('adjacentVerseWithContent returns null at the ends', () => {
    const svc = new CommentaryService(ctx());
    expect(svc.adjacentVerseWithContent('AAA', v(43, 3, 1), 1)).toBe(v(43, 3, 14));
    expect(svc.adjacentVerseWithContent('AAA', v(66, 22, 21), 1)).toBeNull();
    expect(svc.adjacentVerseWithContent('AAA', v(1, 1, 1), -1)).toBeNull();
  });
  it('rawModuleInfo throws not_found when the module has no info', () => {
    const svc = new CommentaryService(ctx({ repos: { NOINFO: fakeRepo([], {}, false) } }));
    expect(() => svc.rawModuleInfo('NOINFO')).toThrowError('No module info found for: NOINFO');
  });
  it('search builds hits with snippet, reference and stripped text', () => {
    const [hit] = new CommentaryService(ctx()).search('AAA', 'loved');
    expect(hit).toMatchObject({ module: 'AAA', moduleName: 'Full X', reference: 'John 3:16', type: 'commentary' });
    expect(hit.snippet).toContain('<strong><u>loved</u></strong>');
    expect(hit.plainText).toBe('Verse 16God so loved');
    expect(new CommentaryService(ctx()).search('AAA', 'God', 0)).toEqual([]);
  });
});

describe('types', () => {
  it('Remote<CommentaryService> satisfies ICommentaryDataProvider', () => {
    expectTypeOf<Remote<CommentaryService>>().toMatchTypeOf<ICommentaryDataProvider>();
  });
});

describe('text helpers', () => {
  it('cleanContent strips wrapper tags and the Verse N label', () => {
    expect(cleanContent('<p><b>Verse 2</b> Text</p>')).toBe('Text');
    expect(cleanContent('<p>Verse 2</p><p>Body</p>')).toBe('Body');
    expect(cleanContent(undefined)).toBe('');
  });
  it('createSnippet centres on the match and highlight wraps terms', () => {
    const text = 'a '.repeat(200) + 'needle ' + 'b '.repeat(200);
    const s = createSnippet(text, 'needle', 60);
    expect(s.startsWith('...')).toBe(true);
    expect(s.endsWith('...')).toBe(true);
    expect(s).toContain('needle');
    expect(highlightSearchTerms('a needle', '"needle"')).toBe('a <strong><u>needle</u></strong>');
  });
  it('formatVerseReference handles ranges across chapters', () => {
    expect(formatVerseReference(v(43, 3, 16), v(43, 3, 18))).toBe('John 3:16-18');
    expect(formatVerseReference(v(43, 3, 16), v(43, 4, 2))).toBe('John 3:16-4:2');
  });
});
