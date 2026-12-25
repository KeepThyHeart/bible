import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../services/electronAPI', () => ({ bibleAPI: { getVerses: vi.fn() } }));
const practicePacks = vi.fn();
vi.mock('../../services/moduleClient', () => ({
  createModuleClient: () => ({ practicePacks: (...a: unknown[]) => practicePacks(...a), practiceList: vi.fn().mockResolvedValue([]), practicePut: vi.fn() }),
}));

import { createTextPort, createRecordPort, createDeviceIdPort, resetPracticeDeviceId, getPracticeService, setPracticeLanguage } from './practiceAPI';

const rows = [
  { verse_id: 41001001, text: 'In the beginning', is_paragraph_start: true, metadata: { heading: ' The Baptist ' } },
  { verse_id: 41001002, text: 'Next verse', is_paragraph_start: false },
];

describe('createTextPort', () => {
  it('maps rows for the whole book and caches per translation and book', async () => {
    const getVerses = vi.fn().mockResolvedValue(rows);
    const port = createTextPort(getVerses);
    const a = await port.getBook('KJV', 41);
    expect(getVerses).toHaveBeenCalledWith('KJV', 41001001, 41999999);
    expect(a).toEqual([
      { id: 41001001, book: 41, chapter: 1, verse: 1, text: 'In the beginning', paragraphStart: true, heading: 'The Baptist' },
      { id: 41001002, book: 41, chapter: 1, verse: 2, text: 'Next verse' },
    ]);
    await port.getBook('KJV', 41);
    expect(getVerses).toHaveBeenCalledTimes(1);
    await port.getBook('ESV', 41);
    await port.getBook('KJV', 42);
    expect(getVerses).toHaveBeenCalledTimes(3);
  });

  it('does not cache a failed load', async () => {
    const getVerses = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(rows);
    const port = createTextPort(getVerses);
    await expect(port.getBook('KJV', 41)).rejects.toThrow('x');
    await Promise.resolve();
    await expect(port.getBook('KJV', 41)).resolves.toHaveLength(2);
  });
});

describe('createRecordPort', () => {
  it('passes list and put through, chunking puts at 500 rows', async () => {
    const bridge = { practiceList: vi.fn().mockResolvedValue([{ key: 'k', value: 1 }]), practicePut: vi.fn().mockResolvedValue(undefined) };
    const port = createRecordPort(() => bridge as never);
    expect(await port.list('passed')).toEqual([{ key: 'k', value: 1 }]);
    await port.put(Array.from({ length: 1001 }, (_, i) => ({ collection: 'passed', key: `k${i}`, value: i })));
    expect(bridge.practicePut.mock.calls.map((c) => c[0].length)).toEqual([500, 500, 1]);
  });
});

describe('device id', () => {
  beforeEach(() => window.localStorage.clear());

  it('is stable until reset', () => {
    const a = createDeviceIdPort().get();
    expect(a).toBeTruthy();
    expect(createDeviceIdPort().get()).toBe(a);
    expect(window.localStorage.getItem('kth.practice.deviceId')).toBe(a);
    resetPracticeDeviceId();
    expect(window.localStorage.getItem('kth.practice.deviceId')).toBeNull();
    expect(createDeviceIdPort().get()).not.toBe(a);
  });
});

describe('getPracticeService pack loading', () => {
  it('loads installed packs through the module channel in the UI language', async () => {
    practicePacks.mockResolvedValue([{
      id: 'kth.romans', title: 'Romanos', books: [45], reviewStatus: 'approved',
      passages: [
        { key: 'a', title: 'A', start: 45001001, end: 45002029, keyVerses: [], parts: [] },
        { key: 'b', title: 'B', start: 45003001, end: 45016027, keyVerses: [], parts: [] },
      ],
    }]);
    setPracticeLanguage('es');
    const books = await getPracticeService().listBooks();
    expect(practicePacks).toHaveBeenCalledWith('es');
    expect(books.find((b) => b.book === 45)).toMatchObject({ id: 'kth.romans', kind: 'pack', passages: 2 });
    expect(books).toHaveLength(66);
    expect(books.filter((b) => b.kind === 'generic')).toHaveLength(65);
    expect((await getPracticeService().passages(45)).map((p) => p.title)).toEqual(['A', 'B']);
  });
});
