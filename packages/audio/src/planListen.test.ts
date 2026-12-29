import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ReadingPlans, type ChapterRef } from '@bible/core/browser';
import { AudioStore } from './AudioStore';
import type { AudioSystem } from './AudioStore';
import { AudioPlayer } from './AudioPlayer';
import type { AudioSourceResolver } from './AudioSourceResolver';
import { FakeAudioReader, FakeOutput, FakeProvider } from './testing';
import { PendingListenStore, PlanListenController, sanitizePending, worthAsking, PENDING_LISTEN_KEY } from './planListen';

const nextChapter = (r: ChapterRef): ChapterRef | null => (r.book === 43 && r.chapter < 3 ? { ...r, chapter: r.chapter + 1 } : null);
const prevChapter = (r: ChapterRef): ChapterRef | null => (r.book === 43 && r.chapter > 1 ? { ...r, chapter: r.chapter - 1 } : null);
const flush = async () => { for (let i = 0; i < 4; i++) await new Promise<void>(r => setTimeout(r, 0)); };

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

let out: FakeOutput; let player: AudioPlayer; let store: AudioStore; let mem: MemStorage;

beforeEach(() => {
  const reader = new FakeAudioReader();
  reader.addTab('A');
  out = new FakeOutput();
  const provider = new FakeProvider('recorded');
  player = new AudioPlayer(out, { nextChapter, prevChapter });
  store = new AudioStore({ reader, modules: { subscribe: () => () => {}, languageOf: () => 'en' } });
  const resolver = { resolve: async () => ({ provider, reason: 'preferred' as const }), cachedAvailability: () => true, options: async () => [], invalidate: () => {}, sourceStatus: async () => [] } as unknown as AudioSourceResolver;
  store.init({ player, resolver, config: {} as AudioSystem['config'] }, null);
  mem = new MemStorage();
});
afterEach(() => { store.reset(); player.dispose(); });

const vid = ReadingPlans.vid;
const view = (): ReadingPlans.TodayView => ({
  enrollmentId: 'e1', planKey: 'stock:x@1', planName: 'Plan', day: 4, restDay: false, completed: false, notStarted: false,
  readings: [
    { index: 0, reading: { start: vid(43, 1, 1), end: vid(43, 1, 1) }, done: false, verses: 1 },
    { index: 1, reading: { start: vid(43, 2, 1), end: vid(43, 2, 1) }, done: false, verses: 1 },
  ],
} as unknown as ReadingPlans.TodayView);

describe('PlanListenController', () => {
  it('records what was heard to the end and ticks nothing; the record survives the controller', async () => {
    const pending = new PendingListenStore(mem);
    const c = new PlanListenController(store, pending, () => new Date('2026-12-29T10:00:00Z'));
    expect(await c.start({ tabId: 'A', view: view(), formatReading: r => `R${r.start}` })).toBe('started');
    await flush();
    expect(pending.load()?.readings.map(r => r.heard)).toEqual([false, false]);
    out.tick(10); // reading 1 (verse 1) ends
    await flush();
    expect(pending.load()?.readings.map(r => r.heard)).toEqual([true, false]);
    expect(worthAsking(pending.load())).toBe(true);
    out.end(); await flush(); // the pause
    out.tick(10); await flush();
    const p = new PendingListenStore(mem).load()!; // "after a reload"
    expect(p.readings.map(r => r.heard)).toEqual([true, true]);
    expect(p.endedAt).toBeTruthy();
    expect(p.day).toBe(4);
    c.dispose();
  });

  it('a skipped reading is not marked heard', async () => {
    const pending = new PendingListenStore(mem);
    const c = new PlanListenController(store, pending);
    await c.start({ tabId: 'A', view: view(), formatReading: () => 'x' });
    await flush();
    store.nextPassage(); await flush();
    out.tick(10); await flush();
    expect(pending.load()?.readings.map(r => r.heard)).toEqual([false, true]);
    c.dispose();
  });

  it('an unanswered question blocks a new listening and is not overwritten', async () => {
    const pending = new PendingListenStore(mem);
    const c = new PlanListenController(store, pending);
    expect(await c.start({ tabId: 'A', view: view(), formatReading: () => 'x' })).toBe('started');
    await flush();
    out.tick(10); await flush();
    const before = JSON.stringify(pending.load());
    expect(pending.load()?.readings.some(r => r.heard)).toBe(true);
    expect(await c.start({ tabId: 'A', view: view(), formatReading: () => 'y' })).toBe('pending');
    expect(JSON.stringify(pending.load())).toBe(before);
    pending.clear();
    expect(await c.start({ tabId: 'A', view: view(), formatReading: () => 'y' })).toBe('started');
    c.dispose();
  });

  it('starts nothing on a rest day', async () => {
    const c = new PlanListenController(store, new PendingListenStore(mem));
    expect(await c.start({ tabId: 'A', view: { ...view(), restDay: true }, formatReading: () => 'x' })).toBe('nothing');
    expect(mem.m.size).toBe(0);
  });
});

describe('sanitizePending', () => {
  const ok = { v: 1, enrollmentId: 'e1', planName: 'P', day: 3, startedAt: '2026-12-29T10:00:00Z', readings: [{ reading: 0, label: 'Job 1', heard: true }] };
  it('accepts a good record and rejects anything off', () => {
    expect(sanitizePending(ok)).toMatchObject({ day: 3 });
    for (const bad of [null, 5, { ...ok, v: 2 }, { ...ok, day: 0 }, { ...ok, readings: [] }, { ...ok, readings: [{ reading: 0, label: '', heard: true }] },
      { ...ok, readings: [{ reading: 0, label: 'x', heard: 'yes' }] }, { ...ok, startedAt: 'nope' }, { ...ok, enrollmentId: 'x'.repeat(200) }]) {
      expect(sanitizePending(bad)).toBeNull();
    }
  });
  it('the store drops a corrupt value', () => {
    mem.setItem(PENDING_LISTEN_KEY, '{oops');
    expect(new PendingListenStore(mem).load()).toBeNull();
    expect(mem.m.has(PENDING_LISTEN_KEY)).toBe(false);
  });
});
