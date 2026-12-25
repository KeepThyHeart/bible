import { describe, it, expect } from 'vitest';
import { InterlinearReadService } from '../InterlinearReadService';
import { StrongsService } from '../StrongsService';
import { extractBriefMeaning } from '../briefMeaning';

const word = (n: number, sn: string, extra = {}) => ({
  wordPositionStart: n, wordPositionEnd: n, originalWord: `o${n}<divineName>`, transliteration: 't', strongsNumber: sn, morphology: 'm', gloss: 'g', ...extra,
});
const bible = (has: boolean) => ({
  hasInterlinearData: () => has,
  getInterlinearWordsForChapter: () => new Map([[43003016, [word(0, 'G2316'), word(1, '')]], [43003017, [word(0, 'H430')]]]),
});
const dictRepo = (rows: Record<string, object>) => ({ getEntryByKey: (k: string) => rows[k] });

function ctx(bibles: Record<string, ReturnType<typeof bible>>, dicts: Record<string, object> = {}) {
  return {
    modules: {
      repo: (_t: string, a: string) => bibles[a] ?? null,
      list: () => Object.keys(bibles).map((a) => ({ abbreviation: a, getAbbreviation: () => a })),
      dictionary: (n: string) => dicts[n] ?? null,
    },
  } as never;
}

describe('InterlinearReadService', () => {
  const dicts = {
    strongsgreek: dictRepo({ '02316': { word: 'theos', definition: 'x:--God, a deity.', partOfSpeech: 'n' } }),
    strongshebrew: dictRepo({}),
  };
  it('gives flat rows with language and the cited Strong\'s entries', () => {
    const out = new InterlinearReadService(ctx({ KJV: bible(true) }, dicts)).getInterlinear(43, 3);
    expect(out.words).toHaveLength(3);
    expect(out.words[0]).toMatchObject({ verseId: 43003016, position: 0, positionEnd: 0, originalWord: 'o0', language: 'Greek' });
    expect(out.words[2].language).toBe('Hebrew');
    expect(out.strongsEntries.G2316).toMatchObject({ word: 'theos', briefMeaning: 'God' });
    expect(out.strongsEntries.H430).toBeUndefined();
  });
  it('answers with no words for an unknown or untagged module', () => {
    const s = new InterlinearReadService(ctx({ KJV: bible(false) }));
    expect(s.getInterlinear(43, 3, 'NOPE')).toEqual({ words: [], strongsEntries: {} });
    expect(s.getInterlinear(43, 3)).toEqual({ words: [], strongsEntries: {} });
  });
  it('defaults to KJV, else the first tagged Bible', () => {
    expect(new InterlinearReadService(ctx({ ASV: bible(false), WEB: bible(true) })).defaultModule()).toBe('WEB');
    expect(new InterlinearReadService(ctx({ KJV: bible(true), WEB: bible(true) })).defaultModule()).toBe('KJV');
  });
  it('extracts a brief meaning', () => {
    expect(extractBriefMeaning('a:--love, charity')).toBe('love');
    expect(extractBriefMeaning('no marker')).toBe('');
  });
});

describe('StrongsService', () => {
  const dicts = { strongsgreek: dictRepo({ '02316': { word: '02316', definition: "2316 θεός theos {theh'-os} a deity", partOfSpeech: 'n' } }) };
  const svc = new StrongsService(ctx({}, dicts));
  it('parses the lexicon head and uppercases the number', () => {
    expect(svc.getEntry('g2316')).toMatchObject({ strongsNumber: 'G2316', word: 'θεός', transliteration: 'theos', pronunciation: "theh'-os", definition: 'a deity' });
  });
  it('rejects bad numbers and unknown entries', () => {
    expect(() => svc.getEntry('x1')).toThrow(expect.objectContaining({ code: 'invalid_input' }));
    expect(() => svc.getEntry('A12')).toThrow(expect.objectContaining({ code: 'not_found', message: 'Entry not found: A12' }));
    expect(() => svc.getEntry('H430')).toThrow(expect.objectContaining({ message: 'Dictionary not available' }));
    expect(() => svc.getEntry('G9')).toThrow(expect.objectContaining({ message: 'Entry not found: G9' }));
  });
});
