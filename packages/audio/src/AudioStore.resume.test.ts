import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { ChapterRef, VerseRef } from '@bible/core/browser';
import { AudioStore } from './AudioStore';
import type { AudioSystem } from './AudioStore';
import { AudioPlayer } from './AudioPlayer';
import type { AudioSourceResolver } from './AudioSourceResolver';
import { FakeAudioReader, FakeOutput, FakeProvider } from './testing';

// Same harness as AudioStore.passages.test.ts: John 1-3, five verses each, 10 s a verse.
const nextChapter = (r: ChapterRef): ChapterRef | null =>
  r.book === 43 && r.chapter < 3 ? { ...r, chapter: r.chapter + 1 } : null;
const prevChapter = (r: ChapterRef): ChapterRef | null =>
  r.book === 43 && r.chapter > 1 ? { ...r, chapter: r.chapter - 1 } : null;

let reader: FakeAudioReader;
let out: FakeOutput;
let player: AudioPlayer;
let store: AudioStore;

const flush = async () => { for (let i = 0; i < 4; i++) await new Promise<void>(r => setTimeout(r, 0)); };
const at = (verse: number, chapter = 1, book = 43): VerseRef => ({ moduleAbbr: 'KJV', book, chapter, verse });
const id = (verse: number, chapter = 1, book = 43) => book * 1_000_000 + chapter * 1_000 + verse;
const cur = () => player.state.current;

beforeEach(() => {
  reader = new FakeAudioReader();
  reader.addTab('A');
  out = new FakeOutput();
  const provider = new FakeProvider('recorded');
  player = new AudioPlayer(out, { nextChapter, prevChapter });
  store = new AudioStore({ reader, modules: { subscribe: () => () => {}, languageOf: () => 'en' } });
  const resolver = {
    resolve: async () => ({ provider, reason: 'preferred' as const }),
    cachedAvailability: () => true,
    options: async () => [],
    invalidate: () => {},
    sourceStatus: async () => [],
  } as unknown as AudioSourceResolver;
  store.init({ player, resolver, config: {} as AudioSystem['config'] } satisfies AudioSystem, null);
});
afterEach(() => { store.reset(); player.dispose(); });

describe('listening place (what the URL names)', () => {
  it('follows the verse being read, stays on pause, and is cleared by Stop', async () => {
    await store.play('A');
    await flush();
    expect(reader.places.get('A')).toBe(id(1));
    out.tick(15);
    await flush();
    expect(reader.places.get('A')).toBe(id(2));
    store.pause();
    await flush();
    expect(store.status).toBe('paused');
    expect(reader.places.get('A')).toBe(id(2));
    store.stop();
    expect(reader.places.get('A')).toBeNull();
  });

  it('moves with the page into the next chapter', async () => {
    await store.play('A');
    await flush();
    out.end();
    await flush();
    expect(reader.followCalls).toContainEqual(['A', 43, 2]);
    expect(reader.places.get('A')).toBe(id(1, 2));
  });

  it('is told only changes', async () => {
    await store.play('A');
    await flush();
    const calls = reader.setListeningPlace.mock.calls.length;
    out.tick(3); // still verse 1
    await flush();
    expect(reader.setListeningPlace.mock.calls.length).toBe(calls);
  });
});

describe('finished chapter (continue off)', () => {
  it('keeps the open player and the place, offering the next chapter', async () => {
    store.setContinueAfterChapter(false);
    store.openPlayer();
    await store.play('A');
    await flush();
    out.tick(45);
    await flush();
    out.end();
    await flush();
    expect(store.status).toBe('idle');
    expect(store.playerOpen).toBe(true);
    expect(store.finished).toMatchObject({ tabId: 'A', book: 43, chapter: 1 });
    const v = store.finished!.verse!;
    expect(reader.places.get('A')).toBe(id(v));
    store.dismissFinished();
    expect(store.playerOpen).toBe(false);
    expect(reader.places.get('A')).toBeNull();
  });

  it('a closed player stays closed (the strip offers the next chapter)', async () => {
    store.setContinueAfterChapter(false);
    store.setLayout('phone');
    await store.play('A');
    await flush();
    out.end();
    await flush();
    expect(store.finished).not.toBeNull();
    expect(store.playerOpen).toBe(false);
  });
});

describe('resume offer', () => {
  it('opens the player, selects the verse, names it, and Resume plays from it', async () => {
    store.offerResume('A', at(4), { reason: 'restored', open: true });
    expect(store.playerOpen).toBe(true);
    expect(store.resumeOffer).toMatchObject({ tabId: 'A', verse: 4, reason: 'restored' });
    expect(reader.markStopped).toHaveBeenCalledWith('A', id(4));
    expect(reader.places.get('A')).toBe(id(4));
    expect(store.status).toBe('idle');
    await store.resumeFromOffer();
    await flush();
    expect(cur()).toEqual(at(4));
    expect(store.resumeOffer).toBeNull();
    expect(store.status).toBe('playing');
  });

  it('a verse picked while it waits is where it resumes', async () => {
    store.offerResume('A', at(4), { reason: 'restored' });
    reader.selection.set('A', id(2));
    store.moveResumeTo('A', id(2));
    expect(store.resumeOffer?.verse).toBe(2);
    expect(reader.places.get('A')).toBe(id(2));
    await store.resumeFromOffer();
    await flush();
    expect(cur()).toEqual(at(2));
  });

  it('a verse in another chapter does not move it', () => {
    store.offerResume('A', at(4), { reason: 'restored' });
    store.moveResumeTo('A', id(2, 2));
    expect(store.resumeOffer?.verse).toBe(4);
  });

  it('closing it drops the URL place but keeps the saved place for Listen', async () => {
    store.offerResume('A', at(4), { reason: 'restored', open: true });
    store.dismissResume();
    expect(store.playerOpen).toBe(false);
    expect(reader.places.get('A')).toBeNull();
    expect(store.bookmarkFor('A')).toMatchObject({ verse: 4 });
    await store.play('A');
    await flush();
    expect(cur()).toEqual(at(4));
  });

  it('leaving the chapter while paused leaves an offer that turns the page back', async () => {
    await store.play('A');
    await flush();
    out.tick(25);
    await flush();
    store.pause();
    await flush();
    reader.navigate('A', 43, 3);
    expect(store.status).toBe('idle');
    expect(store.resumeOffer).toMatchObject({ reason: 'moved', chapter: 1, verse: 3 });
    // The URL shows chapter 3 now: the place (chapter 1) is not in it, the web reader drops the marker itself.
    expect(reader.places.get('A')).toBe(id(3));
    await store.resumeFromOffer();
    await flush();
    expect(reader.followCalls).toContainEqual(['A', 43, 1]);
    expect(cur()).toEqual(at(3));
  });

  it('leaving the chapter while playing just stops, as before', async () => {
    await store.play('A');
    await flush();
    reader.navigate('A', 43, 3);
    expect(store.status).toBe('idle');
    expect(store.resumeOffer).toBeNull();
  });

  it('closing its tab drops it', () => {
    store.offerResume('A', at(4), { reason: 'restored', open: true });
    reader.tabs.delete('A');
    reader.emit();
    expect(store.resumeOffer).toBeNull();
    expect(store.playerOpen).toBe(false);
  });
});

describe('saved player', () => {
  it('a reading in progress is saved as a resume point and restored as an open offer', async () => {
    await store.play('A');
    await flush();
    out.tick(25);
    await flush();
    const saved = store.playerSnapshot();
    expect(saved).toMatchObject({ kind: 'resume', tabId: 'A', book: 43, chapter: 1, verse: 3 });
    store.stop();
    store.closePlayer();
    expect(store.restorePlayer(JSON.parse(JSON.stringify(saved)))).toBe(true);
    expect(store.resumeOffer).toMatchObject({ tabId: 'A', verse: 3, reason: 'restored' });
    expect(store.playerOpen).toBe(true);
  });

  it('a finished chapter is restored as the next-chapter offer', () => {
    expect(store.restorePlayer({ kind: 'finished', tabId: 'A', moduleAbbr: 'KJV', book: 43, chapter: 1, verse: 5 })).toBe(true);
    expect(store.finished).toEqual({ tabId: 'A', moduleAbbr: 'KJV', book: 43, chapter: 1, verse: 5 });
    expect(store.playerOpen).toBe(true);
    expect(reader.places.get('A')).toBe(id(5));
  });

  it('ignores a missing tab and junk', () => {
    expect(store.restorePlayer({ kind: 'resume', tabId: 'Z', moduleAbbr: 'KJV', book: 43, chapter: 1, verse: 2 })).toBe(false);
    const chapters = (b: number) => (b === 43 ? 21 : 0);
    expect(store.restorePlayer({ kind: 'resume', tabId: 'A', moduleAbbr: 'KJV', book: 99, chapter: 1, verse: 2 }, chapters)).toBe(false);
    expect(store.restorePlayer({ kind: 'resume', tabId: 'A', moduleAbbr: 'KJV', book: 43, chapter: 40, verse: 2 }, chapters)).toBe(false);
    expect(store.restorePlayer('nonsense')).toBe(false);
    expect(store.restorePlayer(null)).toBe(false);
    expect(store.resumeOffer).toBeNull();
  });

  it('nothing open: nothing saved', () => {
    expect(store.playerSnapshot()).toBeNull();
  });
});
