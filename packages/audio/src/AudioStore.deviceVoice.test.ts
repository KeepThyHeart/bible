/** A list whose missing chapters an on-device voice reads (`deviceVoice`): the real store, player and resolver over fake providers. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Registry } from '@bible/core/browser';
import type { AudioCapabilities, ChapterRef, IAudioProvider, TranslationAudioIndex } from '@bible/core/browser';
import { AudioPlayer } from './AudioPlayer';
import { AudioSourceResolver } from './AudioSourceResolver';
import { AudioStore } from './AudioStore';
import type { AudioSystem } from './AudioStore';
import type { AudioPassage, PassageEvent } from './passageQueue';
import { FakeAudioReader, FakeOutput, FakeProvider } from './testing';

class Voice extends FakeProvider {
  needsDownload = false;
  override capabilities(): AudioCapabilities { return { ...super.capabilities(), needsDownload: this.needsDownload }; }
  override async voices() { return [{ id: 'amy', label: 'Amy', language: 'en' }, { id: 'bea', label: 'Bea', language: 'en' }]; }
}

const nextChapter = (r: ChapterRef): ChapterRef | null => (r.chapter < 21 ? { ...r, chapter: r.chapter + 1 } : null);
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise<void>(r => setTimeout(r, 0)); };
const notFound = { code: 'not-found', message: 'not recorded', retryable: false };

let reader: FakeAudioReader;
let out: FakeOutput;
let recorded: FakeProvider;
let voice: Voice;
let player: AudioPlayer;
let store: AudioStore;
let events: string[];
/** Chapters of John that are not recorded; the index says so, unless `indexLies`. */
let lacking: number[];
let indexLies: boolean;

const ch = (chapter: number, endChapter?: number): AudioPassage => ({ book: 43, chapter, ...(endChapter ? { endChapter } : {}) });
const play = async (list: AudioPassage[], options = {}, from = 0) => {
  const done = store.playPassages('A', list, from, { fixed: true, tag: 't', deviceVoice: true, ...options });
  await flush();
  return done;
};
/** Start without waiting for the gate to be answered. */
const begin = async (list: AudioPassage[]) => {
  void store.playPassages('A', list, 0, { fixed: true, tag: 't', deviceVoice: true });
  await flush();
};
const endRecording = async () => { out.end(); await flush(); };
const endVoice = async () => { for (let v = 0; v < 5; v++) { out.end(); await flush(); } };

function build(opts: { voices?: boolean; layout?: 'desktop' | 'phone' } = {}): void {
  reader = new FakeAudioReader();
  reader.addTab('A');
  out = new FakeOutput();
  recorded = new FakeProvider('recorded', 'player', 'Recording');
  const serve = recorded.factory;
  recorded.factory = ref => { if (lacking.includes(ref.chapter)) throw notFound; return serve(ref); };
  voice = new Voice('tts:fake', 'engine', 'Voice');
  const providers = new Registry<IAudioProvider>();
  providers.register(recorded);
  providers.register(voice);
  player = new AudioPlayer(out, { nextChapter, prevChapter: () => null });
  const resolver = new AudioSourceResolver({
    providers, engineOrder: opts.voices === false ? [] : ['fake'], engineSupported: async () => true, defaultVoice: () => undefined,
  });
  const index = async (): Promise<TranslationAudioIndex> => ({
    schema: 'kth-audio-index/1', module: 'KJV',
    narrators: [{ id: 'n', label: 'N', language: 'en', rev: '1', books: indexLies ? [43] : [], chapters: { 43: Array.from({ length: 21 }, (_, i) => i + 1).filter(c => !lacking.includes(c)) } }],
  });
  store = new AudioStore({ reader, modules: { subscribe: () => () => {}, languageOf: () => 'en' } });
  store.init({
    player, resolver, config: {} as AudioSystem['config'],
    recordings: { manifests: { translationIndex: index, chapter: async () => null }, locator: {} as never },
  }, null);
  store.setLayout(opts.layout ?? 'desktop');
  events = [];
  store.onPassage(e => events.push(`${e.type} ${(e as PassageEvent).index}`));
}

beforeEach(() => { lacking = [2]; indexLies = false; build(); });
afterEach(() => { store.reset(); player.dispose(); vi.restoreAllMocks(); });

describe('a chapter the recording lacks', () => {
  it('is read by the voice, in its place in the list, and the recording reads on after it', async () => {
    await play([ch(1), ch(2), ch(3)]);
    expect(store).toMatchObject({ status: 'playing', providerId: 'recorded', providerLabel: 'Recording' });
    await endRecording();
    expect(store).toMatchObject({ status: 'playing', providerId: 'tts:fake', providerLabel: 'Voice', voiceId: 'amy' });
    expect(player.state.current).toMatchObject({ chapter: 2, verse: 1 });
    expect(reader.tab('A')).toMatchObject({ chapter: 2 });
    await endVoice();
    expect(store).toMatchObject({ status: 'playing', providerId: 'recorded', providerLabel: 'Recording' });
    await endRecording();
    expect(store.status).toBe('idle');
    expect(events).toEqual(['started 0', 'finished 0', 'started 1', 'finished 1', 'started 2', 'finished 2']);
  });

  it('may be the first one, or one inside a longer passage', async () => {
    await play([ch(2), ch(1, 3)]);
    expect(store.providerId).toBe('tts:fake');
    await endVoice();
    expect(store.providerId).toBe('recorded');
    await endRecording();
    expect(store.providerId).toBe('tts:fake');
    await endVoice();
    expect(store.providerId).toBe('recorded');
    expect(player.state.current).toMatchObject({ chapter: 3 });
    await endRecording();
    expect(events).toEqual(['started 0', 'finished 0', 'started 1', 'finished 1']);
  });

  it('is read in the voice the listener chose, at the chosen speed', async () => {
    store.setEngineVoice('fake', 'en', 'bea');
    store.setPrefs({ rate: 1.3 });
    await play([ch(2)]);
    expect(store.voiceId).toBe('bea');
    expect(voice.openCalls[0].opts).toMatchObject({ voiceId: 'bea', rate: 1.3 });
  });

  it('starts at the verse asked for, and is announced like any other passage', async () => {
    await play([{ book: 43, chapter: 2, verse: 3, endVerse: 4 }], { announce: true });
    expect(player.state.current).toMatchObject({ chapter: 2, verse: 3 });
    expect(voice.openCalls[0].opts).toMatchObject({ readIntro: true, introAt: { chapter: 2, verse: 3 } });
    out.tick(9.9); await flush(); out.end(); await flush();
    expect(player.state.current).toMatchObject({ verse: 4 });
    out.end(); await flush();
    expect(store.status).toBe('idle');
    expect(events).toEqual(['started 0', 'finished 0']);
  });

  it('can be paused and resumed', async () => {
    await play([ch(2)]);
    store.pause();
    expect(store.status).toBe('paused');
    store.resume();
    await flush();
    expect(store).toMatchObject({ status: 'playing', providerId: 'tts:fake' });
    expect(events).toEqual(['started 0']);
  });

  it('another voice chosen while it is read: read on in that one', async () => {
    await play([ch(2)]);
    out.end(); await flush(); // verse 2
    store.setEngineVoice('fake', 'en', 'bea');
    await flush();
    expect(store).toMatchObject({ status: 'playing', providerId: 'tts:fake', voiceId: 'bea' });
    expect(player.state.current).toMatchObject({ chapter: 2, verse: 2 });
  });

  it('Stop while the voice is being looked up starts nothing', async () => {
    await play([ch(1), ch(2)]);
    const resolver = (store as unknown as { system: AudioSystem }).system.resolver;
    let answer!: (v: null) => void;
    vi.spyOn(resolver, 'resolveOnDevice').mockReturnValue(new Promise(r => { answer = r; }));
    await endRecording();
    expect(store.status).toBe('resolving');
    store.stop();
    answer(null);
    await flush();
    expect(store.status).toBe('idle');
    expect(events).not.toContain('missing 1');
  });

  it('after the list is left, the next chapter is the recording again', async () => {
    await play([ch(2)]);
    store.useChapterList();
    await endVoice();
    expect(store).toMatchObject({ status: 'playing', providerId: 'recorded' });
    expect(player.state.current).toMatchObject({ chapter: 3 });
  });
});

describe('moving about while the voice stands in', () => {
  it('paused between two readings: the voice is made ready and waits for Resume', async () => {
    await play([ch(1), ch(2)]);
    const open = recorded.openChapter.bind(recorded);
    let fail!: () => void;
    recorded.openChapter = (ref, o, s) => (ref.chapter === 2 ? new Promise((_, r) => { fail = () => r(notFound); }) : open(ref, o, s));
    await endRecording();
    store.pause();
    const calls = out.playCalls;
    fail();
    await flush();
    expect(store).toMatchObject({ status: 'paused', providerId: 'tts:fake' });
    expect(out.playCalls).toBe(calls);
    store.resume();
    await flush();
    expect(store.status).toBe('playing');
    expect(out.playCalls).toBe(calls + 1);
  });

  it('paused and resumed during the lookup', async () => {
    await play([ch(1), ch(2)]);
    const resolver = (store as unknown as { system: AudioSystem }).system.resolver;
    const real = resolver.resolveOnDevice.bind(resolver);
    let go!: () => void;
    vi.spyOn(resolver, 'resolveOnDevice').mockImplementation(async (...a) => { await new Promise<void>(r => { go = r; }); return real(...a); });
    await endRecording();
    store.pause();
    expect(store.status).toBe('paused');
    store.resume();
    go();
    await flush();
    expect(store).toMatchObject({ status: 'playing', providerId: 'tts:fake' });
  });

  it('the next verse after its last is the recording of the next chapter', async () => {
    await play([ch(2, 3)]);
    for (let v = 0; v < 5; v++) { store.seekVerse(1); await flush(); }
    expect(player.state.current).toMatchObject({ chapter: 3, verse: 1 });
    expect(store).toMatchObject({ status: 'playing', providerId: 'recorded' });
  });

  it('a voice chosen for another language does not disturb it', async () => {
    await play([ch(2)]);
    const opens = voice.openCalls.length;
    store.setEngineVoice('fake', 'es', 'bea');
    await flush();
    expect(voice.openCalls).toHaveLength(opens);
    expect(store.status).toBe('playing');
  });

  it('the list left during the lookup, and no voice: an ordinary error, not an endless wait', async () => {
    await play([ch(1), ch(2)]);
    const resolver = (store as unknown as { system: AudioSystem }).system.resolver;
    let answer!: (v: null) => void;
    vi.spyOn(resolver, 'resolveOnDevice').mockReturnValue(new Promise(r => { answer = r; }));
    await endRecording();
    store.useChapterList();
    answer(null);
    await flush();
    expect(store).toMatchObject({ status: 'error', notice: { key: 'audio.error.not-found' } });
  });
});

describe('when no voice can read it', () => {
  const skipped = ['started 0', 'finished 0', 'missing 1', 'started 2'];

  it('is skipped: no engine for the language', async () => {
    build({ voices: false });
    await play([ch(1), ch(2), ch(3)]);
    await endRecording();
    expect(store).toMatchObject({ status: 'playing', providerId: 'recorded' });
    expect(events).toEqual(skipped);
  });

  it('is skipped: the voice has no text, or does not run in this browser', async () => {
    for (const code of ['not-found', 'unsupported'] as const) {
      build();
      await play([ch(1), ch(2), ch(3)]);
      voice.openFails = { code, message: 'x', retryable: false };
      await endRecording();
      expect(store).toMatchObject({ status: 'playing', providerId: 'recorded' });
      expect(events).toEqual(skipped);
    }
  });

  it('a voice that failed for another reason is an error to retry, not a missing passage', async () => {
    await play([ch(1), ch(2)]);
    voice.openFails = { code: 'network', message: 'x', retryable: true };
    await endRecording();
    expect(store.status).toBe('error');
    expect(events).not.toContain('missing 1');
    store.retry();
    await flush();
    expect(store).toMatchObject({ status: 'playing', providerId: 'tts:fake' });
  });

  it('a failure to reach the recording does not bring in the voice', async () => {
    await play([ch(1), ch(3)]);
    recorded.openFails = { code: 'network', message: 'x', retryable: true };
    await endRecording();
    expect(store).toMatchObject({ status: 'error', providerId: 'recorded' });
    expect(voice.openCalls).toHaveLength(0);
  });

  it('a list that does not ask for it is skipped as before', async () => {
    await play([ch(1), ch(2), ch(3)], { deviceVoice: false });
    await endRecording();
    expect(events).toEqual(skipped);
    expect(voice.openCalls).toHaveLength(0);
  });
});

describe('asking about the voice', () => {
  beforeEach(() => { voice.needsDownload = true; voice.ready = false; });

  it('comes before the first sound, and the voice is downloaded then', async () => {
    await begin([ch(1), ch(2)]);
    expect(store.pendingGate).toMatchObject({ kind: 'download', partOnly: true });
    expect(out.playCalls).toBe(0);
    store.confirmGate();
    await flush();
    expect(voice.prepareCalls).toBe(1);
    expect(store).toMatchObject({ status: 'playing', providerId: 'recorded', progress: null });
    await endRecording();
    expect(store.providerId).toBe('tts:fake');
    expect(voice.prepareCalls).toBe(1);
  });

  it('declined: the recorded passages play, the others are skipped, and it is not asked twice', async () => {
    await begin([ch(1), ch(2), ch(3)]);
    store.cancelGate();
    await flush();
    expect(store).toMatchObject({ status: 'playing', providerId: 'recorded', pendingGate: null });
    await endRecording();
    expect(events).toEqual(['started 0', 'finished 0', 'missing 1', 'started 2']);
    store.prevPassage();
    await flush();
    expect(store.pendingGate).toBeNull();
    expect(voice.prepareCalls).toBe(0);
    await begin([ch(1), ch(2)]); // another list asks again
    expect(store.pendingGate).not.toBeNull();
  });

  it('an answer is for that voice only: another one is asked about', async () => {
    const ready = new Set(['amy']);
    vi.spyOn(voice, 'isReady').mockImplementation((async (id: string) => ready.has(id)) as never);
    const prepare = vi.spyOn(voice, 'prepare').mockImplementation((async (id: string) => { ready.add(id); }) as never);
    await play([ch(1), ch(2)]);
    await endRecording();
    expect(store.voiceId).toBe('amy');
    store.setEngineVoice('fake', 'en', 'bea');
    await flush();
    expect(store.pendingGate).toMatchObject({ kind: 'download', partOnly: true });
    expect(prepare).not.toHaveBeenCalled();
    store.confirmGate();
    await flush();
    expect(store).toMatchObject({ status: 'playing', voiceId: 'bea' });
  });

  it('a voice chosen while the recording plays is asked about when its turn comes', async () => {
    const ready = new Set(['amy']);
    vi.spyOn(voice, 'isReady').mockImplementation((async (id: string) => ready.has(id)) as never);
    const prepare = vi.spyOn(voice, 'prepare').mockImplementation((async (id: string) => { ready.add(id); }) as never);
    await play([ch(1), ch(2)]);
    store.setEngineVoice('fake', 'en', 'bea');
    await flush();
    await endRecording();
    expect(store.pendingGate).not.toBeNull();
    expect(prepare).not.toHaveBeenCalled();
    store.confirmGate();
    await flush();
    expect(store).toMatchObject({ status: 'playing', voiceId: 'bea' });
  });

  it('a download cut short by moving to another passage is taken up again', async () => {
    const prepare = vi.spyOn(voice, 'prepare').mockImplementationOnce((() => new Promise(() => {})) as never);
    await begin([ch(1), ch(3), ch(2)]);
    store.confirmGate();
    await flush();
    store.nextPassage();
    await flush();
    expect(store.pendingGate).toBeNull();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(store).toMatchObject({ status: 'playing', providerId: 'recorded' });
  });

  it('is left out when the list is recorded whole', async () => {
    await play([ch(1), ch(3)]);
    expect(store.pendingGate).toBeNull();
    expect(store.status).toBe('playing');
  });

  it('on a phone is the battery notice, once', async () => {
    build({ layout: 'phone' });
    await begin([ch(1), ch(2)]);
    expect(store.pendingGate).toMatchObject({ kind: 'battery', partOnly: true });
    store.confirmGate();
    await flush();
    expect(store.prefs.phoneBatteryNoticeSeen).toEqual({ fake: true });
    await begin([ch(1), ch(2)]);
    expect(store.pendingGate).toBeNull();
  });

  it('Stop during the download ends it', async () => {
    let signal!: AbortSignal;
    vi.spyOn(voice, 'prepare').mockImplementation(((_v: string, _p: unknown, s: AbortSignal) => { signal = s; return new Promise(() => {}); }) as never);
    await begin([ch(1), ch(2)]);
    store.confirmGate();
    await flush();
    store.stop();
    expect(signal.aborted).toBe(true);
    await flush();
    expect(store.status).toBe('idle');
    expect(out.playCalls).toBe(0);
  });

  it('a failed download: the recording plays, and the voice is tried again when it is needed', async () => {
    const prepare = vi.spyOn(voice, 'prepare').mockRejectedValueOnce({ code: 'network', message: 'x', retryable: true });
    await begin([ch(1), ch(2)]);
    store.confirmGate();
    await flush();
    expect(store).toMatchObject({ status: 'playing', providerId: 'recorded' });
    await endRecording();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(store).toMatchObject({ status: 'playing', providerId: 'tts:fake' });
  });

  it('a recording missing against its index never starts an unasked download', async () => {
    indexLies = true;
    await play([ch(1), ch(2), ch(3)]);
    expect(store.pendingGate).toBeNull();
    await endRecording();
    expect(voice.prepareCalls).toBe(0);
    expect(events).toEqual(['started 0', 'finished 0', 'missing 1', 'started 2']);
  });
});
