/** The real Bible store, audio store and player over a fake provider: what listening marks, and what it says when it cannot go on. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadingPlans as RP } from '@bible/core/browser';

const host = vi.hoisted(() => ({ study: true }));
vi.mock('../../host/appHost', async (original) => ({
  ...(await original<typeof import('../../host/appHost')>()),
  isAppActive: (id: string) => id === 'study' && host.study,
  backToStudy: vi.fn(async () => { host.study = true; }),
}));

import { audioStore } from '../audio/audioStore';
import { buildUiRig, flush, openChapter } from '../audio/lib/uiRig';
import type { UiRig } from '../audio/lib/uiRig';
import { bibleStore } from '../../stores/bibleStore';
import { listenSession, listenToDay, openReading, trackListening } from './listening';
import { planStore, todayIso } from './planStore';
import { isDayDone, isTentative, contentOf, startPlan } from './savedPlan';

const KEY = 'c-0000abcd';
const whole = (book: number, chapter: number): RP.Reading => ({ start: RP.vid(book, chapter, 1), end: RP.vid(book, chapter, RP.versesInChapter(book, chapter)) });
const DAYS = { 1: [whole(43, 1), whole(9, 8), whole(43, 2)], 2: [whole(9, 8)], 3: [whole(43, 3)], 4: [whole(43, 1), whole(9, 8)] };

let rig: UiRig;
let untrack: () => void;
/** Books the recording does not have. */
let lacking: Set<number>;

const day = () => planStore.get(KEY)!;
const content = () => contentOf(day())!;
const endChapter = async () => { rig.out.end(); await flush(); };

async function build(opts: Parameters<typeof buildUiRig>[0] = { recordings: true, engine: false }): Promise<void> {
  await openChapter(43, 3);
  rig = buildUiRig(opts);
  const serve = rig.recorded.factory;
  rig.recorded.factory = (ref) => {
    if (lacking.has(ref.book)) throw { code: 'not-found', message: 'not recorded', retryable: false };
    return serve(ref);
  };
  planStore.put(startPlan({ key: KEY, version: 1, custom: { name: 'Test', dayCount: 4, days: DAYS } }, 1, todayIso()));
  untrack = trackListening();
}

beforeEach(async () => {
  lacking = new Set([9]);
  host.study = true;
  audioStore.reset();
  listenSession.set({ kind: 'idle' });
  await build();
});
afterEach(() => { untrack(); planStore.remove(KEY); audioStore.reset(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('listenToDay', () => {
  it('shows the reading and plays the day as a fixed list; each reading heard is marked', async () => {
    host.study = false;
    await listenToDay(KEY, 3, 0);
    await flush();
    expect(host.study).toBe(true);
    expect(audioStore.queue).toMatchObject({ kind: 'list', fixed: true, tag: `plan:${KEY}:3`, announce: true });
    expect(listenSession.status).toEqual({ kind: 'idle' });
    await endChapter();
    expect(isDayDone(day(), content(), 3)).toBe(true);
    expect(isTentative(day(), { day: 3, reading: 0 })).toBe(true);
    expect(listenSession.status).toEqual({ kind: 'dayFinished', key: KEY, day: 3 });
  });

  it('says which reading has no audio when that is all there was to play', async () => {
    await listenToDay(KEY, 2, 0);
    await flush();
    expect(audioStore.status).toBe('idle');
    expect(listenSession.status).toEqual({ kind: 'missing', key: KEY, day: 2, translation: 'KJV', readings: [0] });
    expect(isDayDone(day(), content(), 2)).toBe(false);
  });

  it('goes on past a reading with no audio, and says so at the end of the day', async () => {
    await listenToDay(KEY, 1, 0);
    await flush();
    await endChapter(); // John 1, then 1 Samuel 8 is skipped
    expect(bibleStore.getActiveTab()).toMatchObject({ book: 43, chapter: 2 });
    expect(listenSession.status.kind).toBe('idle');
    await endChapter();
    expect(day().done).toEqual({ 1: [0, 2] });
    expect(listenSession.status).toMatchObject({ kind: 'missing', day: 1, readings: [1] });
  });

  it('says so when the last reading is the one with no audio', async () => {
    await listenToDay(KEY, 4, 0);
    await flush();
    await endChapter();
    expect(listenSession.status).toMatchObject({ kind: 'missing', day: 4, readings: [1] });
  });

  it('a reading already checked by hand is not reported', async () => {
    planStore.update(KEY, (p) => ({ ...p, done: { 4: [1] } }));
    await listenToDay(KEY, 4, 0);
    await flush();
    await endChapter();
    expect(listenSession.status).toEqual({ kind: 'dayFinished', key: KEY, day: 4 });
  });

  it('names the translation that lacked the reading, not the one switched to since', async () => {
    await listenToDay(KEY, 1, 0);
    await flush();
    await endChapter(); // John 2 plays now
    bibleStore.getActiveTab()!.moduleAbbr = 'ASV';
    (bibleStore as unknown as { notify(): void }).notify();
    await flush(6);
    expect(audioStore.playingModule).toBe('ASV');
    await endChapter();
    expect(listenSession.status).toMatchObject({ kind: 'missing', translation: 'KJV', readings: [1] });
  });

  it('still says so when the page was reloaded after the reading was skipped', async () => {
    const tab = bibleStore.getActiveTab()!;
    sessionStorage.setItem('kth.readingPlans.missing', JSON.stringify({ tag: `plan:${KEY}:1`, readings: { 1: 'KJV' } }));
    const day1 = [{ book: 43, chapter: 1 }, { book: 9, chapter: 8 }, { book: 43, chapter: 2 }];
    await audioStore.playPassages(tab.id, day1, 2, { fixed: true, tag: `plan:${KEY}:1` }); // as the player resumes it
    await flush();
    await endChapter();
    expect(listenSession.status).toMatchObject({ kind: 'missing', day: 1, translation: 'KJV', readings: [1] });
  });

  it('a new try forgets what was missing before', async () => {
    await listenToDay(KEY, 2, 0);
    await flush();
    lacking.clear();
    await listenToDay(KEY, 2, 0);
    await flush();
    expect(audioStore.status).toBe('playing');
    await endChapter();
    expect(listenSession.status.kind).toBe('dayFinished');
  });

  it('starts at once from a chapter the translation does not have', async () => {
    const tab = bibleStore.getActiveTab()!;
    tab.verses = []; // it loaded, and is empty
    await listenToDay(KEY, 3, 0);
    await flush();
    expect(audioStore.status).toBe('playing');
  });

  it('ignores a day the plan does not have', async () => {
    await listenToDay(KEY, 9, 0);
    await listenToDay('gone', 1, 0);
    expect(listenSession.status).toEqual({ kind: 'idle' });
  });
});

describe('a reading the recording lacks, with a device voice', () => {
  const rebuild = async () => { untrack(); audioStore.reset(); await build({ recordings: true, engine: true }); };
  const endVoice = async () => { for (let v = 0; v < 5; v++) await endChapter(); };

  it('is read by the voice, in its place, and marked like the others', async () => {
    await rebuild();
    await listenToDay(KEY, 1, 0);
    await flush();
    expect(audioStore.providerId).toBe('recorded');
    await endChapter();
    expect(audioStore).toMatchObject({ status: 'playing', providerId: 'tts:fake' });
    expect(bibleStore.getActiveTab()).toMatchObject({ book: 9, chapter: 8 });
    expect(day().done).toEqual({ 1: [0] });
    await endVoice();
    expect(audioStore).toMatchObject({ status: 'playing', providerId: 'recorded' });
    expect(day().done).toEqual({ 1: [0, 1] });
    await endChapter();
    expect(isDayDone(day(), content(), 1)).toBe(true);
    expect(listenSession.status).toEqual({ kind: 'dayFinished', key: KEY, day: 1 });
  });

  it('is named as missing when the voice cannot read it either', async () => {
    await rebuild();
    rig.tts.factory = () => { throw { code: 'not-found', message: 'no text', retryable: false }; };
    await listenToDay(KEY, 2, 0);
    await flush(6);
    expect(listenSession.status).toEqual({ kind: 'missing', key: KEY, day: 2, translation: 'KJV', readings: [0] });
    expect(day().done).toEqual({});
  });
});

describe('a translation without audio', () => {
  const rebuild = async (recordings: 'none' | 'unreachable') => {
    untrack();
    audioStore.reset();
    await build({ recordings: false, engine: false });
    const index = async () => { if (recordings === 'unreachable') throw { code: 'network', message: 'x', retryable: true }; return null; };
    (audioStore as unknown as { system: { recordings: unknown } }).system.recordings = { manifests: { translationIndex: vi.fn(index) }, locator: {} };
  };

  it('is named', async () => {
    await rebuild('none');
    await listenToDay(KEY, 3, 0);
    expect(listenSession.status).toEqual({ kind: 'noAudio', key: KEY, day: 3, translation: 'KJV' });
  });

  it('is not claimed when the recordings could not be asked about, and trying again asks again', async () => {
    await rebuild('unreachable');
    await listenToDay(KEY, 3, 0);
    expect(listenSession.status).toEqual({ kind: 'failed', key: KEY, day: 3 });
    vi.mocked(rig.recorded.supports).mockResolvedValue(true);
    await listenToDay(KEY, 3, 0);
    await flush();
    expect(audioStore.status).toBe('playing');
  });

  it('an answer that never comes ends in "could not be started"', async () => {
    await rebuild('none');
    vi.mocked(rig.recorded.supports).mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers();
    const done = listenToDay(KEY, 3, 0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(listenSession.status.kind).toBe('starting');
    await vi.advanceTimersByTimeAsync(20_000);
    await done;
    expect(listenSession.status.kind).toBe('failed');
  });

  it('switched to while playing: says so', async () => {
    vi.spyOn(rig.recorded, 'supports').mockImplementation((async (module: string) => module === 'KJV') as never);
    await listenToDay(KEY, 3, 0);
    await flush();
    const tab = bibleStore.getActiveTab()!;
    tab.moduleAbbr = 'ASV';
    (bibleStore as unknown as { notify(): void }).notify();
    await flush(6);
    expect(audioStore.status).toBe('idle');
    expect(listenSession.status).toEqual({ kind: 'noAudio', key: KEY, day: 3, translation: 'ASV' });
  });
});

it("another list's passages mark nothing", async () => {
  await audioStore.playPassages(bibleStore.getActiveTab()!.id, [{ book: 43, chapter: 3 }], 0, { tag: 'other' });
  await flush();
  await endChapter();
  expect(day().done).toEqual({});
});

it('openReading shows the reading at its first verse', async () => {
  planStore.update(KEY, (p) => ({ ...p, custom: { ...p.custom!, days: { 1: [{ start: RP.vid(43, 2, 3), end: RP.vid(43, 2, 4) }] } } }));
  await openReading(KEY, 1, 0);
  expect(bibleStore.getActiveTab()).toMatchObject({ book: 43, chapter: 2, studyVerse: RP.vid(43, 2, 3) });
});
