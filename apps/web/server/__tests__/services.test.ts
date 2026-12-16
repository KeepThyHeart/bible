import { describe, it, expect } from 'vitest';
import { webServiceContext } from '../services';
import type { SiteSettings } from '../siteSettings';

const votd = { tag: 'votd' } as never;
function fakeDb() {
  const books = { tag: 'books' };
  const tag = { tag: 'tagGraph' };
  return {
    books, tag,
    db: {
      getModuleMetadataRepo: () => ({ getByType: (t: string) => [{ t }] }),
      getBibleRepo: (a: string) => (a === 'KJV' ? { bible: a } : null),
      getCommentaryRepo: (a: string) => ({ commentary: a }),
      getDictionaryRepo: (a: string) => ({ dictionary: a }),
      getTopicalIndexRepo: (a: string) => ({ topical: a }),
      getCrossRefRepo: (a: string) => ({ xref: a }),
      getTagGraphRepo: () => tag,
      getTimelineRepo: () => null,
      getQuizRepo: (a: string) => (a === 'q' ? { quiz: 'q' } : null),
      getBookRepo: () => books,
      getEnrichmentsDb: () => null,
    } as never,
  };
}

describe('webServiceContext', () => {
  it('builds a ServiceContext over the DatabaseManager', () => {
    const { db, books, tag } = fakeDb();
    const ctx = webServiceContext(db, null, { votd });
    expect(ctx.votd).toBe(votd);
    expect(ctx.limits).toEqual({ maxCommentaryModules: 10, maxTopicalModules: 5, maxPage: 200, maxVerseBatch: 500 });
    expect(ctx.visibility).toBeUndefined();
    expect(ctx.modules.list('bible')).toEqual([{ t: 'bible' }]);
    expect(ctx.modules.repo('bible', 'KJV')).toEqual({ bible: 'KJV' });
    expect(ctx.modules.repo('bible', 'XYZ')).toBeNull();
    expect(ctx.modules.repo('commentary', 'mhc')).toEqual({ commentary: 'mhc' });
    expect(ctx.modules.repo('quiz', 'q')).toEqual({ quiz: 'q' });
    expect(ctx.modules.repo('quiz', 'nope')).toBeNull();
    expect(ctx.modules.dictionary('Strongs')).toEqual({ dictionary: 'Strongs' });
    expect(ctx.modules.single('tagGraph')).toBe(tag);
    expect(ctx.modules.single('timeline')).toBeNull();
    expect(ctx.modules.books()).toBe(books);
    expect(ctx.enrichment?.()).toBeNull();
  });

  it('applies site-settings visibility (case-insensitive) and display overrides', () => {
    const settings = {
      bibles: { modules: { KJV: { active: true, shortName: 'K', title: 'King James' }, ASV: { active: false } }, sections: [] },
    } as SiteSettings;
    const ctx = webServiceContext(fakeDb().db, settings, { votd });
    const v = ctx.visibility!;
    expect(v.isVisible('bible', 'kjv')).toBe(true);
    expect(v.isVisible('bible', 'ASV')).toBe(false);
    expect(v.isVisible('bible', 'NIV')).toBe(false);
    expect(v.isVisible('commentary', 'mhc')).toBe(true); // kind not configured: all visible
    expect(v.isVisible('timeline', 'x')).toBe(true);     // unmanaged kind
    expect(v.display?.('bible', 'KJV')).toEqual({ abbreviation: 'K', name: 'King James' });
    expect(v.display?.('bible', 'ASV')).toEqual({ abbreviation: undefined, name: undefined });
    expect(v.display?.('bible', 'NIV')).toBeUndefined();
  });
});
