import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioSegment } from '@bible/core/browser';
import { HtmlAudioOutput } from './HtmlAudioOutput';
import { canEvenVolume, canRoute, createEvenedElement } from './volumeEvening';
import { AudioStore } from './AudioStore';
import type { AudioSystem } from './AudioStore';
import { AudioPlayer } from './AudioPlayer';
import type { AudioSourceResolver } from './AudioSourceResolver';
import { FakeAudioReader, FakeMediaElement, FakeOutput, FakeProvider, asAudioElement } from './testing';

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const seg = (url: string): AudioSegment => ({ id: url, url, mime: 'audio/ogg', offset: 0, verses: [] });
const OWN = '/audio/v1/KJV/x/0/43/003.ogg';
const ELSEWHERE = 'https://cdn.example.net/003.ogg';

/** An AudioContext that remembers what was routed into it. */
class FakeContext extends EventTarget {
  state = 'suspended';
  routed: unknown[] = [];
  refuses = false;
  links: string[] = [];
  destination = { name: 'out' };
  private node(name: string, extra: object = {}) {
    return { name, connect: (to: { name: string }) => { this.links.push(`${name}>${to.name}`); }, disconnect: () => { this.links.push(`${name}-`); }, ...extra };
  }
  createMediaElementSource(el: unknown) { this.routed.push(el); return this.node('source'); }
  createGain() { return this.node('gain', { gain: { value: 1 } }); }
  createDynamicsCompressor() {
    return this.node('limiter', Object.fromEntries(['threshold', 'knee', 'ratio', 'attack', 'release'].map(k => [k, { value: 0 }])));
  }
  resume() { if (this.refuses) return new Promise<void>(() => {}); this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
}

let plain: FakeMediaElement;
let made: Array<{ el: FakeMediaElement; ctx: FakeContext }>;
let out: HtmlAudioOutput;
let nextEl: () => FakeMediaElement;

beforeEach(() => {
  vi.useFakeTimers();
  plain = new FakeMediaElement();
  made = [];
  nextEl = () => new FakeMediaElement();
  out = new HtmlAudioOutput(asAudioElement(plain), () => {
    const el = nextEl();
    const ctx = new FakeContext();
    made.push({ el, ctx });
    return createEvenedElement(asAudioElement(el), ctx as unknown as AudioContext);
  });
});
afterEach(() => { out.dispose(); vi.useRealTimers(); });

const load = async (url: string) => { const p = out.load(seg(url)); await flush(); await p; };
const neverRouted = () => expect(made.every(m => !m.ctx.routed.includes(plain))).toBe(true);

describe('canEvenVolume', () => {
  const env = (userAgent: string, maxTouchPoints = 0) => ({ AudioContext: class {}, navigator: { userAgent, maxTouchPoints } });
  it('needs Web Audio, and leaves iPhone and iPad alone', () => {
    expect(canEvenVolume(env('Mozilla/5.0 (Linux; Android 15) Chrome/140', 5))).toBe(true);
    expect(canEvenVolume(env('Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605'))).toBe(true);
    expect(canEvenVolume(env('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)', 5))).toBe(false);
    expect(canEvenVolume(env('Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605', 5))).toBe(false); // an iPad
    expect(canEvenVolume({ navigator: { userAgent: 'Chrome' } })).toBe(false);
  });
});

it('canRoute: a blob or a file of this site, nothing else', () => {
  const page = 'https://bible.example.org/app/#/x';
  for (const url of ['blob:https://bible.example.org/1', '/audio/1.ogg', 'https://bible.example.org/audio/1.ogg']) expect(canRoute(url, page)).toBe(true);
  for (const url of [ELSEWHERE, 'http://bible.example.org/a.ogg', 'https://bible.example.org:8443/a.ogg', '//cdn.example.net/a.ogg', 'data:audio/wav;base64,AA', 'http://[']) expect(canRoute(url, page)).toBe(false);
});

describe('HtmlAudioOutput with volume evening', () => {
  it('off: nothing is ever built', async () => {
    await load(OWN);
    await out.play();
    await load('blob:x');
    expect(made).toEqual([]);
    expect(plain.src).toBe('blob:x');
  });

  it('on: an element of its own goes through gain and limiter; the plain one is never routed', async () => {
    out.rate = 1.25;
    out.setEvening(true);
    expect(made).toEqual([]); // not before there is something to play
    await load(OWN);
    await out.play();
    expect(made).toHaveLength(1);
    const { el, ctx } = made[0];
    expect(ctx.routed).toEqual([el]);
    expect(ctx.links).toEqual(['source>gain', 'gain>limiter', 'limiter>out']);
    expect(ctx.state).toBe('running');
    expect(el).toMatchObject({ src: OWN, paused: false, playbackRate: 1.25, crossOrigin: 'anonymous' });
    expect(plain.src).toBe('');
    await load('blob:next');
    expect(made).toHaveLength(1); // the graph is kept from one segment to the next
    neverRouted();
  });

  it('time, end and pause come from the element in use, not from the one left', async () => {
    const times: number[] = [];
    const ended = vi.fn();
    out.onTime(t => times.push(t));
    out.onEnded(ended);
    await load(OWN);
    out.setEvening(true);
    await load(OWN);
    plain.advanceTo(9);
    plain.finish();
    expect(times).toEqual([]);
    expect(ended).not.toHaveBeenCalled();
    made[0].el.advanceTo(3);
    made[0].el.finish();
    expect(times).toEqual([3]);
    expect(out.currentTime).toBe(3);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('turned off: what plays next has no graph, and the old one is closed', async () => {
    out.setEvening(true);
    await load(OWN);
    await out.play();
    out.setEvening(false);
    expect(made[0].el.paused).toBe(false); // what is playing is left alone
    await load('blob:next');
    await out.play();
    expect(made).toHaveLength(1);
    expect(made[0].ctx.state).toBe('closed');
    expect(made[0].el).toMatchObject({ src: '', paused: true });
    expect(plain).toMatchObject({ src: 'blob:next', paused: false });
    neverRouted();
  });

  it('on: audio from another origin plays on the plain element, without a graph', async () => {
    out.setEvening(true);
    await load(ELSEWHERE);
    await out.play();
    expect(made).toEqual([]);
    expect(plain).toMatchObject({ src: ELSEWHERE, paused: false });
    await load(OWN);
    await load(ELSEWHERE);
    expect(made[0].ctx.state).toBe('closed');
    expect(made[0].el.src).toBe('');
    expect(plain.src).toBe(ELSEWHERE);
    neverRouted();
  });

  it('an address of ours that fails through the graph (a redirect elsewhere) is played plain', async () => {
    nextEl = () => { const el = new FakeMediaElement(); el.autoReady = false; return el; };
    out.setEvening(true);
    const errors = vi.fn();
    out.onError(errors);
    const p = out.load(seg(OWN));
    made[0].el.fail(4);
    await flush();
    await p;
    expect(plain.src).toBe(OWN);
    expect(made[0].ctx.state).toBe('closed');
    expect(errors).not.toHaveBeenCalled();
  });

  it('a newer load is not overtaken by the older one going back to plain', async () => {
    nextEl = () => { const el = new FakeMediaElement(); el.autoReady = false; return el; };
    out.setEvening(true);
    const first = out.load(seg(OWN)).catch(e => e);
    out.setEvening(false);
    await load('blob:newer');
    expect(await first).toMatchObject({ code: 'aborted' });
    expect(plain.src).toBe('blob:newer');
  });

  it('a browser that will not build a graph plays plain', async () => {
    const own = new HtmlAudioOutput(asAudioElement(plain), () => { throw new Error('no'); });
    own.setEvening(true);
    const p = own.load(seg(OWN));
    await flush();
    await p;
    expect(plain.src).toBe(OWN);
    own.dispose();
  });

  it('a graph the browser keeps asleep asks for a tap', async () => {
    out.setEvening(true);
    await load(OWN);
    made[0].ctx.refuses = true;
    const played = out.play().catch(e => e);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await played).toMatchObject({ code: 'autoplay' });
    expect(made[0].el.paused).toBe(true);
    made[0].ctx.refuses = false;
    await out.play();
    expect(made[0].ctx.state).toBe('running');
  });

  it('refuses every play that waits for the graph, not only the first', async () => {
    out.setEvening(true);
    await load(OWN);
    made[0].ctx.refuses = true;
    const first = out.play().catch(e => e);
    await vi.advanceTimersByTimeAsync(1_000);
    const second = out.play().catch(e => e);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await first).toMatchObject({ code: 'autoplay' });
    expect(await second).toMatchObject({ code: 'autoplay' });
  });

  it('sleeps when nothing has played for a while, and wakes with the next play', async () => {
    out.setEvening(true);
    await load(OWN);
    await out.play();
    out.pause();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(made[0].ctx.state).toBe('running');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(made[0].ctx.state).toBe('suspended');
    await out.play();
    expect(made[0].ctx.state).toBe('running');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(made[0].ctx.state).toBe('running');
  });

  it('dispose closes the graph', async () => {
    out.setEvening(true);
    await load(OWN);
    out.dispose();
    expect(made[0].ctx.state).toBe('closed');
    expect(plain.src).toBe('');
  });
});

describe('the setting', () => {
  const build = (evening: AudioSystem['evening'], saved: object = {}) => {
    const reader = new FakeAudioReader();
    reader.addTab('A');
    const provider = new FakeProvider('recorded');
    const player = new AudioPlayer(new FakeOutput(), { nextChapter: () => null, prevChapter: () => null });
    const store = new AudioStore({ reader, modules: { subscribe: () => () => {}, languageOf: () => 'en' } });
    const resolver = { resolve: async () => ({ provider, reason: 'preferred' }), cachedAvailability: () => true, options: async () => [], invalidate: () => {} } as unknown as AudioSourceResolver;
    const data = new Map([['bible-audio-prefs', JSON.stringify(saved)]]);
    store.init({ player, resolver, config: {} as AudioSystem['config'], evening }, { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } });
    return { store, provider, data, player };
  };
  const settle = async () => { await vi.advanceTimersByTimeAsync(5); await flush(); };

  it('is off by default, remembered, and not offered where it cannot be had', () => {
    const set = vi.fn();
    const { store, data } = build({ set });
    expect(store.canEvenVolume).toBe(true);
    expect(set.mock.calls).toEqual([[false]]);
    store.setPrefs({ evenVolume: true });
    expect(set).toHaveBeenLastCalledWith(true);
    const again = vi.fn();
    build({ set: again }, JSON.parse(data.get('bible-audio-prefs')!));
    expect(again.mock.calls).toEqual([[true]]);
    expect(build(undefined).store.canEvenVolume).toBe(false);
  });

  it.each(['media key', 'a verse picked'])('changed while paused, it also takes effect when %s starts the sound', async (how) => {
    const { store, provider, player } = build({ set: vi.fn() });
    void store.play();
    await settle();
    store.pause();
    store.setPrefs({ evenVolume: true });
    store.setPrefs({ source: 'recorded' }); // settles on the same source
    await settle();
    expect(provider.openCalls).toHaveLength(1);
    if (how === 'media key') player.resume(); else store.jumpToVerse(3);
    await settle();
    expect(provider.openCalls).toHaveLength(2);
    expect(store.status).toBe('playing');
    expect(player.state.current?.verse).toBe(how === 'media key' ? 1 : 3);
  });

  it('takes effect at once while playing, from the verse being read, and on Resume when paused', async () => {
    const { store, provider } = build({ set: vi.fn() });
    void store.play();
    await settle();
    expect(provider.openCalls).toHaveLength(1);
    store.setPrefs({ evenVolume: true });
    await settle();
    expect(provider.openCalls).toHaveLength(2);
    expect(store.status).toBe('playing');
    store.setPrefs({ autoScroll: false });
    await settle();
    expect(provider.openCalls).toHaveLength(2);
    store.pause();
    store.setPrefs({ evenVolume: false });
    await settle();
    expect(store.status).toBe('paused');
    expect(provider.openCalls).toHaveLength(2);
    store.resume();
    await settle();
    expect(provider.openCalls).toHaveLength(3);
    expect(store.status).toBe('playing');
  });
});
