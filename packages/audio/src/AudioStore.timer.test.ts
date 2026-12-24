import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { ChapterRef } from '@bible/core/browser';
import { AudioStore } from './AudioStore';
import type { AudioSystem } from './AudioStore';
import { AudioPlayer } from './AudioPlayer';
import type { AudioSourceResolver } from './AudioSourceResolver';
import { FakeAudioReader, FakeOutput, FakeProvider } from './testing';

// John 1-3, five verses each. The audio takes 10 s a verse; the estimate (200 characters at the
// default 0.07 s a character) says 14 s a verse, so a chapter is estimated at 70 s.
const nextChapter = (r: ChapterRef): ChapterRef | null => (r.book === 43 && r.chapter < 3 ? { ...r, chapter: r.chapter + 1 } : null);
const prevChapter = (r: ChapterRef): ChapterRef | null => (r.book === 43 && r.chapter > 1 ? { ...r, chapter: r.chapter - 1 } : null);

let reader: FakeAudioReader;
let out: FakeOutput;
let player: AudioPlayer;
let store: AudioStore;

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise<void>(r => setTimeout(r, 0)); };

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
  const system: AudioSystem = {
    player, resolver, config: {} as AudioSystem['config'],
    // A paragraph starts at verses 1 and 3 of each chapter.
    chapterText: async (_m, _b, _c) => [1, 2, 3, 4, 5].map(verse => ({ verse, text: 'a'.repeat(200), paragraphStart: verse === 1 || verse === 3 })),
    chapterCount: b => (b === 43 ? 3 : 0),
  };
  store.init(system, null);
  store.setPrefs({ readChapterIntro: false });
});
afterEach(() => { store.reset(); player.dispose(); });

async function playFromStart(): Promise<void> {
  await store.play('A');
  await flush();
}

describe('stop timer', () => {
  it('set before the reading, it waits and starts with it', async () => {
    store.setContinueAfterChapter(false);
    store.setTimer(30);
    expect(store.timer.minutes).toBe(30);
    expect(store.timer.remaining).toBe(1800);
    expect(store.prefs.continueAfterChapter).toBe('next-chapter');
    expect(store.timer.stop).toBeNull(); // nothing is read yet
    await playFromStart();
    await flush();
    expect(store.timer.minutes).toBe(30);
    expect(store.timer.stop).not.toBeNull();
  });

  it('a waiting timer goes when the player is closed', () => {
    store.setTimer(30);
    store.setTimer(null);
    expect(store.timer.minutes).toBeNull();
  });

  it('chapters: finishes the chapter the target falls in (20/80)', async () => {
    store.setTimerUnit('chapter');
    await playFromStart();
    store.setTimer(2); // 120 s: 50 s into chapter 2 (70-140 s), 71 %: finish chapter 2
    await flush();
    expect(store.timer.stop).toMatchObject({ chapter: 2, verse: 5, chapterEnd: true });
    expect(store.timer.remaining).toBe(120); // counts down from the time picked, not the stop
    expect(store.timer.earlier).toMatchObject({ chapter: 1 });
    expect(store.timer.later).toMatchObject({ chapter: 3 });
  });

  it('chapters: stops after the previous chapter when the target is early in one', async () => {
    await playFromStart();
    store.setTimer(1.25); // 75 s: 5 s (7 %) into chapter 2: stop after chapter 1
    await flush();
    expect(store.timer.stop).toMatchObject({ chapter: 1, verse: 5 });
  });

  it('paragraphs: stops at the paragraph end, and the player offers the next verse', async () => {
    store.openPlayer();
    await playFromStart();
    store.setTimerUnit('paragraph');
    store.setTimer(0.5); // 30 s: just past the first paragraph (verses 1-2, 28 s): stop after verse 2
    await flush();
    expect(store.timer.stop).toMatchObject({ chapter: 1, verse: 2, chapterEnd: false });
    out.tick(15);
    await flush();
    out.tick(20); // verse 2 is over
    await flush();
    expect(store.status).toBe('idle');
    expect(store.resumeOffer).toMatchObject({ reason: 'timer', chapter: 1, verse: 3, stoppedAfter: 2 });
    expect(store.playerOpen).toBe(true);
    expect(store.timer.minutes).toBeNull();
    expect(reader.places.get('A')).toBe(43_001_003);
    await store.resumeFromOffer();
    await flush();
    expect(player.state.current).toMatchObject({ chapter: 1, verse: 3 });
  });

  it('a stop at a chapter end with Continue on resumes at the next chapter', async () => {
    await playFromStart();
    store.setTimer(1); // 60 s, 86 % of chapter 1: stop after chapter 1
    await flush();
    expect(store.timer.stop).toMatchObject({ chapter: 1, verse: 5 });
    out.tick(49);
    await flush();
    out.tick(50);
    await flush();
    out.end();
    await flush();
    expect(store.status).toBe('idle');
    expect(store.resumeOffer).toMatchObject({ reason: 'timer', chapter: 2, verse: 1 });
    expect(store.resumeOffer?.stoppedAfter).toBeUndefined();
  });

  it('‹ / › move the stop and pin it', async () => {
    store.setTimerUnit('chapter');
    await playFromStart();
    store.setTimer(2);
    await flush();
    store.stepTimerStop(1);
    expect(store.timer.stop).toMatchObject({ chapter: 3 });
    expect(store.timer.pinned).toBe(true);
    expect(store.timer.later).toBeNull();
    store.stepTimerStop(1); // nothing later
    expect(store.timer.stop).toMatchObject({ chapter: 3 });
    store.stepTimerStop(-1);
    store.stepTimerStop(-1);
    expect(store.timer.stop).toMatchObject({ chapter: 1 });
  });

  it('+ with no timer starts one at the end of this chapter; − from there turns it off', async () => {
    store.setTimerUnit('chapter');
    store.setContinueAfterChapter(false);
    await playFromStart();
    store.stepTimerStop(1);
    await flush();
    expect(store.timer.minutes).not.toBeNull();
    expect(store.timer.stop).toMatchObject({ chapter: 1, verse: 5 });
    expect(store.timer.pinned).toBe(true);
    expect(store.prefs.continueAfterChapter).toBe('next-chapter');
    store.stepTimerStop(1);
    expect(store.timer.stop).toMatchObject({ chapter: 2, verse: 5 });
    store.stepTimerStop(-1);
    store.stepTimerStop(-1);
    expect(store.timer.minutes).toBeNull();
    expect(store.timer.stop).toBeNull();
  });

  it('picking a timer turns Continue on', async () => {
    store.setContinueAfterChapter(false);
    await playFromStart();
    store.setTimer(2);
    await flush();
    expect(store.prefs.continueAfterChapter).toBe('next-chapter');
    expect(store.timer.stop).toMatchObject({ chapter: 2 });
    expect(store.timer.atEnd).toBe(false);
  });

  it('turning Continue off while it runs: the chapter end comes first, nothing is cut', async () => {
    await playFromStart();
    store.setTimer(2);
    await flush();
    store.setContinueAfterChapter(false);
    await flush();
    expect(store.timer.stop).toMatchObject({ chapter: 1, verse: 5 });
    expect(store.timer.atEnd).toBe(true);
    out.end();
    await flush();
    expect(store.resumeOffer).toBeNull();
    expect(store.finished).toMatchObject({ chapter: 1 });
  });

  it('a playlist keeps Continue as it is, and says when it ends', async () => {
    store.setContinueAfterChapter(false);
    await store.playPassages('A', [{ book: 43, chapter: 1, verse: 1, endVerse: 3 }, { book: 43, chapter: 2, verse: 4 }]);
    await flush();
    store.setTimer(30);
    await flush();
    expect(store.prefs.continueAfterChapter).toBe('stop');
    expect(store.timer.atEnd).toBe(true); // the list (John 1:1-3 and 2:4, 56 s) ends long before 30 min
    expect(store.timer.stop).toMatchObject({ chapter: 2, verse: 4 });
    expect(await store.estimateReadingEnd()).toBe(56);
  });

  it('no end in sight with Repeat on', async () => {
    await playFromStart();
    store.setPassageLoop('list');
    expect(await store.estimateReadingEnd(60)).toBeNull();
  });

  it('off, and Stop, clear it', async () => {
    await playFromStart();
    store.setTimer(2);
    await flush();
    store.setTimer(null);
    expect(store.timer.minutes).toBeNull();
    expect(store.timer.stop).toBeNull();
    store.setTimer(2);
    await flush();
    store.stop();
    expect(store.timer.minutes).toBeNull();
  });

  it('a faster speed moves the stop later for the same time', async () => {
    await playFromStart();
    store.setTimer(2);
    await flush();
    expect(store.timer.stop).toMatchObject({ chapter: 2 });
    store.setPrefs({ rate: 2 }); // 35 s a chapter now: 120 s is 15 s (43 %) into chapter 4 -- past the end: chapter 3
    await flush();
    expect(store.timer.stop).toMatchObject({ chapter: 3 });
  });
});
