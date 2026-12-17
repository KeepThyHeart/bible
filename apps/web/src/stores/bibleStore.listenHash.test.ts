/** The audio marker in the URL (`#/KJV/43/3/5/listen`), the audio place, and tab ids kept across a reload. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { bibleStore, hashWriteMode, browserBackStep } from './bibleStore';

const provider = {
  getChapter: vi.fn(async (module: string, book: number, chapter: number) => ({
    verses: [1, 2, 3, 4, 5, 6].map(v => ({
      verse_id: book * 1000000 + chapter * 1000 + v, book_number: book, chapter, verse: v,
      text: module, text_html: module, is_paragraph_start: false, words_of_christ: false,
    })),
    hasInterlinearData: false,
    coveredBooks: undefined,
  })),
  getVerseOfTheDay: vi.fn(async () => null),
};

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
  bibleStore.tabs = [];
  bibleStore.activeTabId = '';
  bibleStore.listenRequest = null;
  bibleStore.init(provider as never, 'KJV');
});

describe('audio place in the URL', () => {
  it('names the verse being read with the marker, replacing (never pushing) as it moves', async () => {
    await bibleStore.navigateTo(43, 3);
    const tab = bibleStore.getActiveTab()!;
    const len = history.length;
    bibleStore.setAudioPlace(tab.id, 43003002);
    expect(window.location.hash).toBe('#/KJV/43/3/2/listen');
    bibleStore.setAudioPlace(tab.id, 43003003);
    expect(window.location.hash).toBe('#/KJV/43/3/3/listen');
    expect(history.length).toBe(len);
  });

  it('drops the marker when the player closes, keeping the verse the URL named', async () => {
    await bibleStore.navigateTo(43, 3, 4);
    const tab = bibleStore.getActiveTab()!;
    bibleStore.setAudioPlace(tab.id, 43003002);
    bibleStore.setAudioPlace(tab.id, null);
    expect(window.location.hash).toBe('#/KJV/43/3/4');
  });

  it('shows no marker while the tab shows another chapter', async () => {
    await bibleStore.navigateTo(43, 3);
    const tab = bibleStore.getActiveTab()!;
    bibleStore.setAudioPlace(tab.id, 43003002);
    await bibleStore.navigateTo(43, 5);
    expect(window.location.hash).toBe('#/KJV/43/5');
    await bibleStore.navigateTo(43, 3);
    expect(window.location.hash).toBe('#/KJV/43/3/2/listen');
  });

  it('follows the audio page turn into the next chapter', async () => {
    await bibleStore.navigateTo(43, 3);
    const tab = bibleStore.getActiveTab()!;
    bibleStore.setAudioPlace(tab.id, 43004001); // the place moves first; the page follows
    expect(window.location.hash).toBe('#/KJV/43/3');
    await bibleStore.navigateTo(43, 4, undefined, { follow: true, tabId: tab.id });
    expect(window.location.hash).toBe('#/KJV/43/4/1/listen');
  });

  it('leaves the URL alone for a tab in the background', async () => {
    await bibleStore.navigateTo(43, 3);
    const first = bibleStore.getActiveTab()!;
    bibleStore.addTab();
    expect(bibleStore.getActiveTab()!.id).not.toBe(first.id);
    await bibleStore.navigateTo(43, 1);
    const before = window.location.hash;
    bibleStore.setAudioPlace(first.id, 43003002);
    expect(window.location.hash).toBe(before);
  });
});

describe('opening a marked URL', () => {
  it('opens the verse and leaves a listen request for the audio player', async () => {
    expect(await bibleStore.navigateFromHash('#/KJV/43/3/5/listen')).toBe(true);
    const tab = bibleStore.getActiveTab()!;
    expect(tab.chapter).toBe(3);
    expect(tab.studyVerse).toBe(43003005);
    expect(bibleStore.takeListenRequest()).toEqual({ tabId: tab.id, verseId: 43003005 });
    expect(bibleStore.takeListenRequest()).toBeNull();
  });

  it('a plain URL makes no request; the marker without audio just goes away', async () => {
    await bibleStore.navigateFromHash('#/KJV/43/3/5');
    expect(bibleStore.listenRequest).toBeNull();
    await bibleStore.navigateFromHash('#/KJV/43/2/4/listen/');
    expect(window.location.hash).toBe('#/KJV/43/2/4');
  });

  it('the marker counts as the same passage for history and Back', () => {
    expect(hashWriteMode('#/KJV/43/3/5/listen', '#/KJV/43/3/6/listen', true)).toBe('replace');
    expect(hashWriteMode('#/KJV/43/3/5/listen', '#/KJV/43/4', true)).toBe('push');
    const tab = { moduleAbbr: 'KJV', book: 43, chapter: 3, history: [], historyIndex: -1 };
    expect(browserBackStep(tab, '#/KJV/43/3/5/listen')).toBe('none');
  });
});

describe('tab ids', () => {
  it('survive a reload, so what was saved per tab finds it again', async () => {
    await bibleStore.navigateTo(43, 3);
    const id = bibleStore.getActiveTab()!.id;
    bibleStore.saveSession();
    bibleStore.tabs = [];
    bibleStore.activeTabId = '';
    bibleStore.init(provider as never, 'KJV');
    expect(bibleStore.tabs.map(t => t.id)).toContain(id);
  });
});
