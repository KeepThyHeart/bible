import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createTextPort, getDeviceId, DEVICE_ID_KEY, practiceSeedFromUrl, lazyRecordPort, createPackLoader } from './practicePorts';

vi.mock('../../host/appHost', () => ({ getShellContext: () => ({ providers: { bible: {} } }) }));
vi.mock('../../userdata/userData', () => ({ getUserData: vi.fn() }));

const verse = (chapter: number, verse: number, extra = {}) => ({
  verse_id: 1_000_000 + chapter * 1000 + verse, book_number: 1, chapter, verse, text: `<i>t</i> ${chapter}:${verse}`,
  text_html: '', is_paragraph_start: verse === 1, words_of_christ: false, ...extra,
});

describe('device id', () => {
  beforeEach(() => localStorage.clear());
  it('persists in localStorage', () => {
    const a = getDeviceId();
    expect(localStorage.getItem(DEVICE_ID_KEY)).toBe(a);
    expect(getDeviceId()).toBe(a);
  });
  it('falls back to memory when storage throws', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('no'); });
    const a = getDeviceId();
    expect(getDeviceId()).toBe(a);
    spy.mockRestore();
  });
});

describe('text port', () => {
  it('maps verses, orders chapters, limits concurrency and caches', async () => {
    let inflight = 0; let peak = 0;
    const getChapter = vi.fn(async (_m: string, _b: number, c: number) => {
      inflight++; peak = Math.max(peak, inflight);
      await new Promise((r) => setTimeout(r, 1));
      inflight--;
      return { verses: [verse(c, 1, { section_heading: 'H' }), verse(c, 2)] };
    });
    const port = createTextPort(() => ({ getChapter }), () => 10);
    const out = await port.getBook('KJV', 1);
    expect(out).toHaveLength(20);
    expect(out[0]).toEqual({ id: 1001001, book: 1, chapter: 1, verse: 1, text: 't 1:1', paragraphStart: true, heading: 'H' });
    expect(out[1].heading).toBeUndefined();
    expect(out[19].chapter).toBe(10);
    expect(peak).toBeLessThanOrEqual(4);
    await port.getBook('KJV', 1);
    expect(getChapter).toHaveBeenCalledTimes(10);
  });
});

describe('seed and records', () => {
  it('reads practiceSeed in test mode', () => {
    expect(practiceSeedFromUrl('?practiceSeed=7')).toBe(7);
    expect(practiceSeedFromUrl('?x=1')).toBeUndefined();
  });
  it('opens the store lazily, once', async () => {
    const open = vi.fn(async () => ({ items: { list: () => [], putAll: vi.fn() } as never }));
    const port = lazyRecordPort(open);
    expect(open).not.toHaveBeenCalled();
    expect(await port.list('c')).toEqual([]);
    await port.list('c');
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('pack loader', () => {
  const pack = { id: 'kth.mark', title: 'Mark', books: [41] };
  it('fetches per language, caches, and does not remember failures', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValue({ ok: true, json: async () => ({ packs: [pack] }) });
    let lang = 'pt-BR';
    const load = createPackLoader(() => lang, 'http://x', fetchFn as never);
    await expect(load()).rejects.toThrow('API error 500');
    expect(await load()).toEqual([pack]);
    await load();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn).toHaveBeenLastCalledWith('http://x/api/quiz/practice-packs?lang=pt-BR');
    lang = 'en';
    await load();
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});
