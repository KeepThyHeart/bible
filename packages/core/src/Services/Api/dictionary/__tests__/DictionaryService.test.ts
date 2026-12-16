import { describe, it, expect } from 'vitest';
import { DictionaryService } from '../DictionaryService';

const entry = (entryKey: string, word: string, definition = '', extra = {}) => ({ entryKey, word, definition, ...extra });
const easton = {
  searchByTitle: (q: string) => [entry('LOVE', 'Love', 'affection '.repeat(40))].filter((e) => e.word.toLowerCase().startsWith(q.toLowerCase())),
  searchEntries: (q: string) => [entry('LOVE', 'Love', 'x'), entry('BELOVED', 'Beloved', 'y')].filter((e) => e.word.toLowerCase().includes(q.toLowerCase())),
  getEntryByKey: (k: string) => (k === 'LOVE' ? entry('LOVE', 'Love', 'affection', { partOfSpeech: 'n' }) : undefined),
  getModuleInfo: () => ({ metadata: { newline_handling: 'significant' } }),
  getLetterIndex: () => [{ letter: 'L', count: 1 }],
  browseByLetter: (_l: string | null, _n: number, _o: number) => ({ entries: [{ entryKey: 'LOVE', word: 'Love' }], total: 1 }),
  getAdjacentEntries: () => ({ prev: null, next: { entryKey: 'LOVE', word: 'Love' } }),
  getEntryCount: () => 7,
};
const greek = {
  searchByTitle: () => [],
  searchEntries: () => [],
  getAllEntries: () => [entry('00026', '00026', "26 ἀγάπη ajgavph agape {ag-ah'-pay} from 25; love")],
  getModuleInfo: () => undefined,
  getEntryByKey: (k: string) => (k === '00026' ? entry('00026', '00026', "26 ἀγάπη ajgavph agape {ag-ah'-pay} from 25; love") : undefined),
};

function svc(hidden: string[] = []) {
  const repos: Record<string, unknown> = { Easton: easton, strongsgreek: greek };
  const mods = [['Easton', 'Easton Dictionary'], ['strongsgreek', 'Strongs Greek']].map(([a, n]) => ({ abbreviation: a, getAbbreviation: () => a, moduleName: n, languageCode: 'en' }));
  return new DictionaryService({
    modules: { list: () => mods, dictionary: (n: string) => repos[n] ?? null },
    visibility: {
      isVisible: (_t: string, a: string) => !hidden.includes(a),
      display: (_t: string, a: string) => (a === 'Easton' ? { abbreviation: 'ED', name: 'Eastons' } : undefined),
    },
  } as never);
}

describe('DictionaryService', () => {
  it('lists visible dictionaries under their display names', () => {
    expect(svc(['strongsgreek']).getAvailable()).toEqual([{ abbreviation: 'ED', name: 'Eastons', language_code: 'en' }]);
  });
  it('searches across dictionaries, Strong\'s direct key first, snippets cut to 200 chars', () => {
    const hits = svc().searchAll('G26');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ entry_key: '00026', word: 'ἀγάπη', transliteration: 'agape', module_abbr: 'strongsgreek' });
    const love = svc().searchAll('love');
    expect(love[0].definition?.length).toBe(200);
    expect(svc().searchAll('')).toEqual([]);
  });
  it('searches one dictionary and puts a direct Strong\'s hit first', () => {
    expect(svc().search('Easton', 'lov').map((h) => h.entry_key)).toEqual(['LOVE', 'BELOVED']);
    expect(svc().search('strongsgreek', 'g26')[0]).toMatchObject({ entry_key: '00026', word: 'ἀγάπη' });
    expect(svc(['Easton']).search('Easton', 'lov')).toEqual([]);
  });
  it('gives an entry with the module\'s newline handling, or throws', () => {
    expect(svc().getEntry('Easton', 'LOVE')).toMatchObject({ entry_key: 'LOVE', newline_handling: 'significant' });
    expect(svc().getEntry('strongsgreek', 'G26')).toMatchObject({ word: 'ἀγάπη', definition: 'from 25; love' });
    expect(() => svc().getEntry('Easton', 'NOPE')).toThrow(expect.objectContaining({ code: 'not_found', message: 'Entry not found' }));
    expect(() => svc(['Easton']).getEntry('Easton', 'LOVE')).toThrow(expect.objectContaining({ code: 'module_not_found' }));
  });
  it('answers empty for a hidden dictionary', () => {
    const s = svc(['Easton']);
    expect(s.getLetters('Easton')).toEqual([]);
    expect(s.browse('Easton', 'L', 10)).toEqual({ entries: [], total: 0 });
    expect(s.getAdjacent('Easton', 'LOVE')).toEqual({ prev: null, next: null });
    expect(s.getCount('Easton')).toEqual({ count: 0 });
  });
  it('browses, navigates and counts', () => {
    const s = svc();
    expect(s.browse('Easton', 'L', 10)).toEqual({ entries: [{ entry_key: 'LOVE', word: 'Love' }], total: 1, letter: 'L' });
    expect(s.getAdjacent('Easton', 'X').next).toEqual({ entry_key: 'LOVE', word: 'Love' });
    expect(s.getCount('Easton')).toEqual({ count: 7 });
  });
});
