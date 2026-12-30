import { describe, expect, it, vi } from 'vitest';
import { createCatalogLoader, createExploreTextPort, createSectionLoader, createTestingKeyVerifier, createTestingStorage, installedBibleOf, TESTING_STORAGE_KEY } from './exploreService';

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

describe('explore service wiring', () => {
  it('loads one section: the url carries language and badge version; 404 is null; other failures throw', async () => {
    const fetchFn = vi.fn(async (url: RequestInfo | URL) => (String(url).includes('missing') ? json(404, {}) : String(url).includes('broken') ? json(500, {}) : json(200, { section: { badge: 'b', section: 's', revision: 1, steps: [], questions: [], quotes: [] } })));
    const load = createSectionLoader('http://x', fetchFn as unknown as typeof fetch);
    expect(await load('kth.genesis', 'flood', 'en', 3)).toMatchObject({ section: 's' });
    expect(fetchFn.mock.calls[0]![0]).toBe('http://x/api/explore/badges/kth.genesis/sections/flood?lang=en&v=3');
    expect(await load('kth.genesis', 'missing', 'en', 3)).toBeNull();
    await expect(load('kth.genesis', 'broken', 'en', 3)).rejects.toThrow('500');
  });

  it('loads a badge catalog: the url carries language, version and a Bible uuid (not an abbreviation); 404 is null', async () => {
    const fetchFn = vi.fn(async (url: RequestInfo | URL) => (String(url).includes('missing') ? json(404, {}) : json(200, { catalog: { badge: 'b', entries: [], quotes: [] } })));
    const load = createCatalogLoader('http://x', fetchFn as unknown as typeof fetch);
    expect(await load('kth.genesis', 'en', 3, '0b6e9a3c-1f2d-4c5e-8a7b-9c0d1e2f3a4b')).toMatchObject({ badge: 'b' });
    expect(fetchFn.mock.calls[0]![0]).toBe('http://x/api/explore/badges/kth.genesis/catalog?lang=en&v=3&bible=0b6e9a3c-1f2d-4c5e-8a7b-9c0d1e2f3a4b');
    await load('kth.genesis', 'ru', 3, 'KJV');
    expect(fetchFn.mock.calls[1]![0]).toBe('http://x/api/explore/badges/kth.genesis/catalog?lang=ru&v=3');
    expect(await load('missing', 'en', 1, 'KJV')).toBeNull();
    await expect(createCatalogLoader('http://x', (async () => json(500, {})) as unknown as typeof fetch)('b', 'en', 1, 'x')).rejects.toThrow('500');
  });

  it('the text port gives the plain text and the styles of its words, one chapter once', async () => {
    const getChapter = vi.fn(async () => ({ verses: [
      { verse_id: 1001001, chapter: 1, verse: 1, text: 'In the beginning God created', text_html: 'In the beginning <span class="divine-name">God</span> <span class="supplied">created</span>', is_paragraph_start: true },
      { verse_id: 1001002, chapter: 1, verse: 2, text: 'And the earth was', text_html: 'And the earth was' },
    ] }));
    const port = createExploreTextPort(() => ({ getChapter }) as never);
    const verses = await port.getChapter('KJV', 1, 1);
    expect(verses[0]).toMatchObject({ id: 1001001, text: 'In the beginning God created' });
    expect(verses[0]!.spans).toEqual([{ type: 'divine_name', start: 3, end: 3 }, { type: 'supplied', start: 4, end: 4 }]);
    expect(verses[1]!.spans).toBeUndefined();
    await port.getChapter('KJV', 1, 1);
    expect(getChapter).toHaveBeenCalledTimes(1);
  });

  it('verifies a testing key: only a 200 with ok true; a failure is a no', async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push([String(url), init]);
      return JSON.parse(String(init?.body)).key === 'yes' ? json(200, { ok: true }) : json(404, {});
    }) as typeof fetch;
    const verify = createTestingKeyVerifier('http://x', fetchFn);
    expect(await verify('yes')).toBe(true);
    expect(await verify('no')).toBe(false);
    expect(calls[0]![0]).toBe('http://x/api/explore/testing');
    expect(await createTestingKeyVerifier('http://x', (async () => { throw new Error('offline'); }) as typeof fetch)('yes')).toBe(false);
  });

  it('keeps the testing switch in local storage, and survives storage that is unavailable', () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } } as unknown as Storage;
    const t = createTestingStorage(() => store);
    expect(t.get()).toBe(false);
    t.set(true);
    expect(data.get(TESTING_STORAGE_KEY)).toBe('1');
    expect(t.get()).toBe(true);
    t.set(false);
    expect(data.has(TESTING_STORAGE_KEY)).toBe(false);
    const broken = createTestingStorage(() => { throw new Error('blocked'); });
    expect(broken.get()).toBe(false);
    expect(() => broken.set(true)).not.toThrow();
    expect(createTestingStorage(() => undefined).get()).toBe(false);
  });

  it('finds an installed Bible by its module uuid: the translation id and label; an unknown uuid is null', () => {
    const modules = [{ module_uuid: 'u-kjv', abbreviation: 'KJV' }, { module_uuid: 'u-bsb', abbreviation: 'BSB' }, { abbreviation: 'NOUUID' }];
    expect(installedBibleOf('u-bsb', modules)).toEqual({ translation: 'BSB', label: 'BSB' });
    expect(installedBibleOf('u-xyz', modules)).toBeNull();
    expect(installedBibleOf('', modules)).toBeNull();
  });
});
