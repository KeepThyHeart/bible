/** The heading and the text of a Bible pane must always be the same chapter, however slowly loads come back. */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ chapters: [] as { book: number; chapter: number; resolve: () => void; reject: () => void }[] }));
const NAMES: Record<number, string> = { 21: 'Ecclesiastes', 43: 'John' };

vi.mock('../../../services/electronAPI', () => ({
  bibleAPI: {
    getAvailableBibles: vi.fn().mockResolvedValue([]),
    getInitialData: vi.fn().mockResolvedValue(null),
    getBookName: vi.fn().mockImplementation(async (n: number) => NAMES[n]),
    getChapter: vi.fn().mockImplementation((_abbr: string, book: number, chapter: number) =>
      new Promise((res, rej) => {
        h.chapters.push({
          book, chapter,
          resolve: () => res({ verses: [{ verse_id: book * 1_000_000 + chapter * 1000 + 1, verse: 1, text: NAMES[book] }] }),
          reject: () => rej(new Error('slow failure')),
        });
      })),
    getVerse: vi.fn().mockResolvedValue(null),
  },
  commentaryAPI: {
    getAvailableCommentaries: vi.fn().mockResolvedValue([]),
    getEntriesForVerse: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('../../helpers/sessionNotifier', () => ({ markSessionDirty: vi.fn() }));

import { useBibleStore } from '../../useBibleStore';

const P = 'race_panel';
const KJV = { abbreviation: 'KJV', name: 'King James Version', database_path: 'bible_kjv.db', module_id: 1 };
const store = () => useBibleStore.getState();
const flush = () => new Promise((r) => setTimeout(r, 0));
const call = (book: number) => h.chapters.find((c) => c.book === book)!;
const shown = () => {
  const ps = store().getPanelState(P);
  const id = ps.openTabs[0].tabId;
  return {
    heading: `${ps.currentBookName} ${ps.currentChapter}`, book: ps.currentBook,
    text: ps.versesByTab.get(id)?.[0]?.text, loading: ps.loadingByTab.get(id), error: ps.errorByTab.get(id) ?? null,
  };
};
const ECCL_3 = { heading: 'Ecclesiastes 3', book: 21, text: 'Ecclesiastes', loading: false, error: null };

describe('chapter loads that finish out of order', () => {
  beforeEach(() => {
    h.chapters.length = 0;
    useBibleStore.setState({ panels: new Map(), sessionPanelStates: new Map(), availableBibles: [KJV], initialLoadComplete: false });
    store().initPanel(P);
  });

  it('a slow earlier chapter does not replace the text of a later one', async () => {
    store().openBible(P, KJV.abbreviation, KJV.name); // the default John 3, still loading
    const nav = store().loadChapter(P, 21, 3);
    await flush();
    call(21).resolve();
    await nav;
    call(43).resolve();
    await flush();
    expect(shown()).toEqual(ECCL_3);
  });

  it('a slow earlier failure does not put an error over a later chapter', async () => {
    store().openBible(P, KJV.abbreviation, KJV.name);
    const nav = store().loadChapter(P, 21, 3);
    await flush();
    call(21).resolve();
    await nav;
    call(43).reject();
    await flush();
    expect(shown()).toEqual(ECCL_3);
  });

  it('an earlier load does not end the loading state of the one still wanted', async () => {
    store().openBible(P, KJV.abbreviation, KJV.name);
    const nav = store().loadChapter(P, 21, 3);
    await flush();
    call(43).resolve();
    await flush();
    expect(shown()).toMatchObject({ heading: 'Ecclesiastes 3', loading: true, text: undefined });
    call(21).resolve();
    await nav;
    expect(shown()).toEqual(ECCL_3);
  });

  it('the passage saved with the session is the one shown, not the one that loaded last', async () => {
    store().openBible(P, KJV.abbreviation, KJV.name);
    const first = store().loadChapter(P, 43, 4);
    await flush();
    const second = store().loadChapter(P, 21, 3);
    await flush();
    call(21).resolve();
    await second;
    h.chapters.filter((c) => c.book === 43).forEach((c) => c.resolve());
    await first;
    expect(shown()).toEqual(ECCL_3);
    expect(store().getPanelState(P).openTabs[0]).toMatchObject({ book: 21, chapter: 3, bookName: 'Ecclesiastes' });
  });

  it('a session restore that finishes after the reader moved on leaves the new passage alone', async () => {
    const tab = {
      tabId: 'KJV-saved', abbreviation: 'KJV', name: KJV.name, displayMode: 'standard', moduleId: 1,
      book: 21, chapter: 3, bookName: 'Ecclesiastes', selectedVerseId: null, history: [], historyIndex: 0,
    };
    useBibleStore.setState({ sessionPanelStates: new Map([[P, { tab } as never]]) });
    const restore = store().restorePanelFromSession(P);
    const nav = store().loadChapter(P, 43, 3);
    await flush();
    call(43).resolve();
    await nav;
    call(21).resolve();
    await restore;
    expect(shown()).toEqual({ heading: 'John 3', book: 43, text: 'John', loading: false, error: null });
    expect(store().getPanelState(P).openTabs[0]).toMatchObject({ book: 43, chapter: 3, bookName: 'John' });
  });
});
