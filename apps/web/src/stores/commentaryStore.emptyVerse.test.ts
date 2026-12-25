/**
 * Overview accordion, first expand on a verse the commentary says nothing about.
 *
 * Repro: open #/KJV/40/5 (Matthew 5:1 selected) and expand Family Bible Notes,
 * whose notes in that chapter start at 5:3. The first expand said "No content
 * for this verse"; collapsing and expanding again showed the chapter's notes.
 *
 * The per-verse fast path answered with the verse's empty list, while the
 * background warm-up cached the chapter; the second expand then got the chapter
 * and the accordion's "no verse match, show the chapter" fallback kicked in.
 * Both expands must give the chapter.
 */
import type { ICommentaryDataProvider } from '../providers/interfaces';
import type { CommentaryEntryData } from '../types';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { commentaryStore, HOME_TAB_ID } from './commentaryStore';

const MATT_5_1 = 40005001;
const MATT_5_3 = 40005003;

const entry = (verseId: number): CommentaryEntryData => ({
  entry_id: verseId, verse_id_start: verseId, verse_id_end: verseId, entry_level: 'verse', content: `notes ${verseId}`, word_count: 1,
});

describe('commentaryStore.fetchModuleEntries on a verse with no notes', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let getCommentary: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // Per-verse endpoint: 5:1 has nothing.
    fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ entries: [] }) }) as unknown as Response);
    vi.stubGlobal('fetch', fetchMock);
    getCommentary = vi.fn(async () => ({ entries: [entry(MATT_5_3)] }));
    (commentaryStore as unknown as { provider: ICommentaryDataProvider }).provider = {
      getCommentary: getCommentary as unknown as ICommentaryDataProvider['getCommentary'],
      getAllCommentary: vi.fn(async () => ({ modules: {} })) as never,
      // The per-verse fast path goes through the provider; these tests stub the wire.
      getVerseEntries: (async (m: string, id: number) => (await fetch(`/api/commentary/${m}/verse/${id}`)).json()) as unknown as ICommentaryDataProvider['getVerseEntries'],
    } as unknown as ICommentaryDataProvider;
    commentaryStore.tabs = [{ id: HOME_TAB_ID, moduleAbbr: '__home__', moduleName: 'Overview' }];
    commentaryStore.activeTabId = HOME_TAB_ID;
    commentaryStore.entriesByTab.clear();
    (commentaryStore as unknown as { entriesScope?: Map<string, unknown> }).entriesScope?.clear();
    commentaryStore.syncedBook = 40;
    commentaryStore.syncedChapter = 5;
  });

  afterEach(() => vi.unstubAllGlobals());

  it('answers with the chapter on the first expand, as on the second', async () => {
    const first = await commentaryStore.fetchModuleEntries('Family', 40, 5, MATT_5_1);
    expect(first.map(e => e.verse_id_start)).toEqual([MATT_5_3]);
    const second = await commentaryStore.fetchModuleEntries('Family', 40, 5, MATT_5_1);
    expect(second.map(e => e.verse_id_start)).toEqual([MATT_5_3]);
  });

  it('still answers a verse that has notes from the per-verse endpoint', async () => {
    fetchMock.mockImplementation(async () => ({ ok: true, json: async () => ({ entries: [entry(MATT_5_3)] }) }) as unknown as Response);
    const got = await commentaryStore.fetchModuleEntries('Family', 40, 5, MATT_5_3);
    expect(got.map(e => e.verse_id_start)).toEqual([MATT_5_3]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
