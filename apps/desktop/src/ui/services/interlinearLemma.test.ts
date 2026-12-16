import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./electronAPI', () => ({
  dictionaryAPI: { getEntryByKey: vi.fn() },
}));

import { dictionaryAPI } from './electronAPI';
import {
  canonicalStrongs,
  clearLemmaCache,
  extractLemma,
  lexiconKeysFor,
  numbersNeedingLemma,
  parseStrongsRef,
  resolveLemmas,
} from './interlinearLemma';

const getEntryByKey = vi.mocked(dictionaryAPI.getEntryByKey);

// The two real shapes: Greek opens with the headword; the stock Hebrew entry has
// transliteration only; the BDB-glosses entry opens with pointed Hebrew.
const GREEK_ENTRY = { word: '01607', definition: '1607 ἐκπορεύομαι ejkporeuvomai ekporeuomai {ek-por-yoo\'-om-ahee} from 1537 and 4198; to depart' };
const STOCK_HEBREW_ENTRY = { word: '00430', definition: "430 'elohiym el-o-heem' plural of 433; gods in the ordinary sense" };
const BDB_ENTRY = { word: 'H0430', definition: 'H0430H430 אֱלֹהִים n. m. pl. 1 . pl. in number.' };

describe('Strong\'s number handling', () => {
  it('parses every spelling the modules use to one canonical key', () => {
    expect(canonicalStrongs('H0559')).toBe('H559');
    expect(canonicalStrongs('H03881')).toBe('H3881');
    expect(canonicalStrongs('strong:G2532')).toBe('G2532');
    expect(canonicalStrongs('H1254a')).toBe('H1254a');
    expect(canonicalStrongs('')).toBeNull();
    expect(canonicalStrongs('not a number')).toBeNull();
    expect(parseStrongsRef('G846')).toEqual({ prefix: 'G', number: 846, suffix: '' });
  });

  it('keys the Strong\'s lexicons by 5-digit number and others by prefixed 4-digit number', () => {
    expect(lexiconKeysFor('H0430', 'StrongsHebrew')).toEqual(['00430']);
    expect(lexiconKeysFor('G1607', 'StrongsGreek')).toEqual(['01607']);
    expect(lexiconKeysFor('H430', 'BDBGlosses_Strongs')).toEqual(['H0430']);
    expect(lexiconKeysFor('H1254a', 'BDBGlosses_Strongs')).toEqual(['H1254a', 'H1254']);
  });
});

describe('extractLemma', () => {
  it('takes the Greek headword from the opening line of the entry', () => {
    expect(extractLemma('G1607', GREEK_ENTRY)).toBe('ἐκπορεύομαι');
  });

  it('finds pointed Hebrew in a lexicon that has it', () => {
    expect(extractLemma('H0430', BDB_ENTRY)).toBe('אֱלֹהִים');
  });

  it('returns null for a Hebrew entry that is transliteration only (the stock Strong\'s Hebrew)', () => {
    expect(extractLemma('H0430', STOCK_HEBREW_ENTRY)).toBeNull();
  });

  it('does not take Latin text for a Greek word, and tolerates a missing entry', () => {
    expect(extractLemma('G1', { word: 'x', definition: '1 alpha alpha alpha {al-fah} the letter' })).toBeNull();
    expect(extractLemma('G1', null)).toBeNull();
  });
});

describe('numbersNeedingLemma', () => {
  it('lists only rows with no original word, once each, under the canonical key', () => {
    expect(
      numbersNeedingLemma([
        { originalWord: 'και', strongsNumber: 'G2532' },
        { originalWord: '', strongsNumber: 'H0559' },
        { strongsNumber: 'H00559' },
        { originalWord: '  ', strongsNumber: 'strong:H3478' },
        { originalWord: '', strongsNumber: '' },
      ]),
    ).toEqual(['H559', 'H3478']);
  });
});

describe('resolveLemmas', () => {
  beforeEach(() => {
    clearLemmaCache();
    getEntryByKey.mockReset();
  });

  it('falls back from the stock Hebrew lexicon to the next one, and caches the answer', async () => {
    getEntryByKey.mockImplementation(async (abbr: string) =>
      abbr === 'StrongsHebrew' ? STOCK_HEBREW_ENTRY : abbr === 'BDBGlosses_Strongs' ? BDB_ENTRY : null,
    );

    const first = await resolveLemmas(['H0430', 'H00430']);
    expect(first.get('H430')).toBe('אֱלֹהִים');
    expect(getEntryByKey).toHaveBeenCalledWith('StrongsHebrew', '00430');
    expect(getEntryByKey).toHaveBeenCalledWith('BDBGlosses_Strongs', 'H0430');

    const calls = getEntryByKey.mock.calls.length;
    await resolveLemmas(['H430']);
    expect(getEntryByKey.mock.calls.length).toBe(calls);
  });

  it('resolves Greek from the Strong\'s Greek lexicon alone', async () => {
    getEntryByKey.mockResolvedValue(GREEK_ENTRY);
    const lemmas = await resolveLemmas(['G1607']);
    expect(lemmas.get('G1607')).toBe('ἐκπορεύομαι');
    expect(getEntryByKey).toHaveBeenCalledTimes(1);
  });

  it('leaves a number out when nothing has its word, and survives a lexicon that is not installed', async () => {
    getEntryByKey.mockRejectedValue(new Error('Dictionary not available'));
    const lemmas = await resolveLemmas(['H0430', 'G1607']);
    expect(lemmas.size).toBe(0);
  });
});
