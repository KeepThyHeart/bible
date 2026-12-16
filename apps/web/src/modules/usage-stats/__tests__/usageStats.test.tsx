/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/preact';
import { createBeaconQueue } from '../beacon';
import { noteSearch, noteFeature, setUsageSink } from '../signal';
import { OPT_OUT_KEY } from '../optOut';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

const seed = vi.hoisted(() => ({ tab: undefined as any, appId: null as string | null }));
vi.mock('../../../stores/bibleStore', () => ({ bibleStore: { getActiveTab: () => seed.tab } }));
vi.mock('../../../host/appHost', () => ({ appHost: { getSnapshot: () => ({ activeId: seed.appId }) } }));

async function body(blob: Blob): Promise<any> {
  return JSON.parse(await blob.text());
}

describe('beacon queue', () => {
  let t = 0;
  let sent: { url: string; data: Blob }[];
  const make = (extra = {}) =>
    createBeaconQueue({ endpoint: '/api/usage', now: () => t, send: (url, data) => (sent.push({ url, data }), true), getLang: () => 'en', isOnline: () => true, ...extra });
  beforeEach(() => { t = 0; sent = []; });

  it('sends exactly {v, lang, ref, events} as text/plain, ref once', async () => {
    const q = make();
    q.push({ t: 'view' });
    q.setRef('google.com');
    q.push({ t: 'chapter', b: 43, c: 3, tr: 'KJV' });
    q.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].data.type).toBe('text/plain');
    const b = await body(sent[0].data);
    expect(Object.keys(b).sort()).toEqual(['events', 'lang', 'ref', 'v']);
    expect(b.v).toBe(1);
    q.push({ t: 'search', k: 'keyword' });
    q.flush();
    expect(Object.keys(await body(sent[1].data)).sort()).toEqual(['events', 'lang', 'v']);
    q.stop();
  });

  it('splits into beacons of at most 50 events', async () => {
    const q = make({ max: 200 });
    for (let i = 0; i < 120; i++) q.push({ t: 'feature', k: 'quiz' });
    q.flush();
    expect(sent).toHaveLength(3);
    expect((await body(sent[0].data)).events).toHaveLength(50);
    expect((await body(sent[2].data)).events).toHaveLength(20);
    q.stop();
  });

  it('caps the queue and drops stale events', async () => {
    const q = make();
    for (let i = 0; i < 150; i++) q.push({ t: 'view' });
    q.flush();
    const total = (await Promise.all(sent.map((s) => body(s.data)))).reduce((n, b) => n + b.events.length, 0);
    expect(total).toBe(100);
    sent = [];
    q.push({ t: 'view' });
    t = 600001 + 1;
    q.flush();
    expect(sent).toHaveLength(0);
    q.stop();
  });

  it('holds while offline', () => {
    let online = false;
    const q = make({ isOnline: () => online });
    q.push({ t: 'view' });
    q.flush();
    expect(sent).toHaveLength(0);
    online = true;
    q.flush();
    expect(sent).toHaveLength(1);
    q.stop();
  });

  it('sends on interval and clear/stop stop sending', () => {
    vi.useFakeTimers();
    const q = make({ intervalMs: 1000 });
    q.push({ t: 'view' });
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(1);
    q.push({ t: 'view' });
    q.clear();
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(1);
    q.stop();
    vi.useRealTimers();
  });
});

describe('signal', () => {
  it('is a no-op without a sink and delivers once set', () => {
    const search = vi.fn();
    const feature = vi.fn();
    setUsageSink(null);
    noteSearch('keyword');
    noteFeature('quiz');
    setUsageSink({ search, feature });
    expect(search).not.toHaveBeenCalled();
    noteSearch('strongs');
    noteFeature('quiz');
    expect(search).toHaveBeenCalledWith('strongs');
    expect(feature).toHaveBeenCalledWith('quiz');
    setUsageSink(null);
  });
});

describe('module activate', () => {
  const sendBeacon = vi.fn(() => true);
  beforeEach(() => {
    localStorage.clear();
    sendBeacon.mockClear();
    Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
    vi.resetModules();
  });
  afterEach(() => {
    delete (navigator as any).globalPrivacyControl;
    Object.defineProperty(navigator, 'doNotTrack', { value: null, configurable: true });
  });

  async function run() {
    const mod = await import('../module');
    const subs: { dispose(): void }[] = [];
    await mod.activate({ subscriptions: subs } as any);
    window.dispatchEvent(new Event('pagehide'));
    return { mod, subs };
  }

  it('sends a view beacon when allowed, and flushes on dispose', async () => {
    const { subs } = await run();
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const sig = await import('../signal');
    sig.noteSearch('keyword');
    subs.forEach((s) => s.dispose());
    expect(sendBeacon).toHaveBeenCalledTimes(2);
    sig.noteSearch('keyword');
    expect(sendBeacon).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['GPC', () => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true })],
    ['DNT', () => Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true })],
    ['opt-out', () => localStorage.setItem(OPT_OUT_KEY, '1')],
  ])('does nothing with %s', async (_n, setup) => {
    setup();
    const { mod } = await run();
    const sig = await import('../signal');
    sig.noteSearch('keyword');
    mod.hooks!['reader.chapterRendered']!({ book: 43, chapter: 3, module: 'KJV' });
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it('opting back in during the session restarts sending', async () => {
    const { mod, subs } = await run();
    const oo = await import('../optOut');
    oo.setOptedOut(true);
    sendBeacon.mockClear();
    mod.hooks!['reader.chapterRendered']!({ book: 1, chapter: 1, module: 'KJV' });
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBeacon).not.toHaveBeenCalled();
    oo.setOptedOut(false);
    mod.hooks!['reader.chapterRendered']!({ book: 1, chapter: 2, module: 'KJV' });
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBeacon).toHaveBeenCalled();
    const blob = (sendBeacon.mock.calls.at(-1) as any)[1] as Blob;
    const events = JSON.parse(await blob.text()).events;
    expect(events).toContainEqual({ t: 'chapter', b: 1, c: 2, tr: 'KJV' });
    subs.forEach((s) => s.dispose());
  });

  it('an app switch counts a view and a feature', async () => {
    const { mod } = await run();
    sendBeacon.mockClear();
    mod.hooks!['app.didActivate']!({ appId: 'quiz' } as any);
    window.dispatchEvent(new Event('pagehide'));
    const blob = (sendBeacon.mock.calls[0] as any)[1] as Blob;
    expect(JSON.parse(await blob.text()).events).toEqual([{ t: 'view' }, { t: 'feature', k: 'quiz' }]);
  });

  it('seeds the current chapter and app, without double counting the later hooks', async () => {
    seed.tab = { moduleAbbr: 'KJV', book: 43, chapter: 3 };
    seed.appId = 'study';
    const mod = await import('../module');
    await mod.activate({ subscriptions: [] } as any);
    mod.hooks!['reader.chapterRendered']!({ book: 43, chapter: 3, module: 'KJV' });
    mod.hooks!['app.didActivate']!({ appId: 'study' } as any);
    window.dispatchEvent(new Event('pagehide'));
    const blob = (sendBeacon.mock.calls[0] as any)[1] as Blob;
    expect(JSON.parse(await blob.text()).events).toEqual([
      { t: 'view' },
      { t: 'chapter', b: 43, c: 3, tr: 'KJV' },
      { t: 'feature', k: 'study' },
    ]);
    seed.tab = undefined;
    seed.appId = null;
  });

  it('skips each seeded chapter once, and seeds none outside the reader app', async () => {
    seed.tab = { moduleAbbr: 'KJV', book: 43, chapter: 3 };
    seed.appId = 'study';
    let mod = await import('../module');
    await mod.activate({ subscriptions: [] } as any);
    mod.hooks!['reader.chapterRendered']!({ book: 1, chapter: 1, module: 'KJV' });
    mod.hooks!['reader.chapterRendered']!({ book: 43, chapter: 3, module: 'KJV' }); // seeded: skipped
    mod.hooks!['reader.chapterRendered']!({ book: 43, chapter: 3, module: 'KJV' }); // a real re-render: counted
    window.dispatchEvent(new Event('pagehide'));
    let blob = (sendBeacon.mock.calls.at(-1) as any)[1] as Blob;
    expect(JSON.parse(await blob.text()).events.filter((e: any) => e.t === 'chapter')).toEqual([
      { t: 'chapter', b: 43, c: 3, tr: 'KJV' },
      { t: 'chapter', b: 1, c: 1, tr: 'KJV' },
      { t: 'chapter', b: 43, c: 3, tr: 'KJV' },
    ]);
    seed.tab = undefined;
    seed.appId = null;
  });

  it('does not seed a chapter when another app is active', async () => {
    seed.tab = { moduleAbbr: 'KJV', book: 43, chapter: 3 };
    seed.appId = 'present';
    const mod = await import('../module');
    await mod.activate({ subscriptions: [] } as any);
    window.dispatchEvent(new Event('pagehide'));
    const blob = (sendBeacon.mock.calls.at(-1) as any)[1] as Blob;
    expect(JSON.parse(await blob.text()).events).toEqual([{ t: 'view' }, { t: 'feature', k: 'present' }]);
    seed.tab = undefined;
    seed.appId = null;
  });

  it('chapter hook queues chapter with translation only', async () => {
    const { mod } = await run();
    sendBeacon.mockClear();
    mod.hooks!['reader.chapterRendered']!({ book: 43, chapter: 3, module: 'KJV' });
    window.dispatchEvent(new Event('pagehide'));
    const blob = (sendBeacon.mock.calls[0] as any)[1] as Blob;
    expect(JSON.parse(await blob.text()).events).toEqual([{ t: 'chapter', b: 43, c: 3, tr: 'KJV' }]);
  });
});

describe('PrivacySettingsView', () => {
  beforeEach(() => localStorage.clear());
  it('stores the opt-out as a boolean and clears it again', async () => {
    const { default: View } = await import('../PrivacySettingsView');
    const { getByRole } = render(<View />);
    const sw = getByRole('switch') as HTMLInputElement;
    expect(sw.checked).toBe(true);
    fireEvent.click(sw);
    expect(localStorage.getItem(OPT_OUT_KEY)).toBe('1');
    fireEvent.click(sw);
    expect(localStorage.getItem(OPT_OUT_KEY)).toBeNull();
  });
});
