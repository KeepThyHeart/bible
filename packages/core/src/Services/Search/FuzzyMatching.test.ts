import { describe, it, expect } from 'vitest';
import {
  isStopWord, stemPrefix, isWordForm, maxEditsForLength, editDistance,
  buildVocabulary, wordsOf, nearWords, suggestCorrection,
} from './FuzzyMatching';

describe('isStopWord', () => {
  it('recognises general English stop words, case-insensitively', () => {
    for (const w of ['the', 'so', 'of', 'The', 'AND']) expect(isStopWord(w)).toBe(true);
  });
  it('recognises archaic Bible stop words', () => {
    for (const w of ['thou', 'thee', 'thy', 'unto', 'hath', 'ye']) expect(isStopWord(w)).toBe(true);
  });
  it('does not treat content words as stop words', () => {
    for (const w of ['love', 'shepherd', 'world']) expect(isStopWord(w)).toBe(false);
  });
});

describe('stemPrefix', () => {
  it('strips one inflectional suffix', () => {
    expect(stemPrefix('loved')).toBe('lov');
    expect(stemPrefix('love')).toBe('lov');
    expect(stemPrefix('loveth')).toBe('lov');
    expect(stemPrefix('loving')).toBe('lov');
    expect(stemPrefix('works')).toBe('work');
  });
  it('lower-cases and drops non-alphanumerics', () => {
    expect(stemPrefix("Loved!")).toBe('lov');
  });
  it('leaves short words alone (needs 3 letters to remain)', () => {
    expect(stemPrefix('sin')).toBe('sin');
    expect(stemPrefix('ing')).toBe('ing');
    expect(stemPrefix('be')).toBe('be');
    expect(stemPrefix('God')).toBe('god');
  });
});

describe('isWordForm', () => {
  it('accepts inflections of lov', () => {
    for (const w of ['love', 'loved', 'loveth', 'lovest', 'loving', 'lovers']) {
      expect(isWordForm(w, 'lov'), w).toBe(true);
    }
  });
  it('accepts doubled final consonant (sin)', () => {
    expect(isWordForm('sinned', 'sin')).toBe(true);
    expect(isWordForm('sinneth', 'sin')).toBe(true);
    expect(isWordForm('sins', 'sin')).toBe(true);
  });
  it('rejects different words that merely start with the stem', () => {
    expect(isWordForm('knowledge', 'know')).toBe(false);
    expect(isWordForm('faithfully', 'faith')).toBe(false);
    expect(isWordForm('seventy', 'seven')).toBe(false);
    expect(isWordForm('against', 'again')).toBe(false);
    expect(isWordForm('timothy', 'tim')).toBe(false);
  });
  it('rejects words that do not start with the stem, and an empty stem', () => {
    expect(isWordForm('hate', 'lov')).toBe(false);
    expect(isWordForm('love', '')).toBe(false);
  });
});

describe('maxEditsForLength', () => {
  it('follows the length bands', () => {
    expect([0, 1, 3].map(maxEditsForLength)).toEqual([0, 0, 0]);
    expect([4, 5].map(maxEditsForLength)).toEqual([1, 1]);
    expect([6, 7, 8].map(maxEditsForLength)).toEqual([2, 2, 2]);
    expect([9, 10, 15].map(maxEditsForLength)).toEqual([3, 3, 3]);
  });
});

describe('editDistance', () => {
  it('is 0 for equal strings and the length for an empty side', () => {
    expect(editDistance('love', 'love')).toBe(0);
    expect(editDistance('', 'abc')).toBe(3);
    expect(editDistance('abc', '')).toBe(3);
  });
  it('counts insert, delete, substitute as 1', () => {
    expect(editDistance('armor', 'armour')).toBe(1);
    expect(editDistance('world', 'word')).toBe(1);
    expect(editDistance('cat', 'cut')).toBe(1);
    expect(editDistance('kitten', 'sitting')).toBe(3);
  });
  it('counts an adjacent transposition as 1', () => {
    expect(editDistance('beleive', 'believe')).toBe(1);
    expect(editDistance('wrold', 'world')).toBe(1);
  });
  it('returns max + 1 early once the distance exceeds max', () => {
    expect(editDistance('abcdef', 'uvwxyz', 2)).toBe(3);
    expect(editDistance('a', 'abcdefgh', 2)).toBe(3);
    expect(editDistance('beleive', 'believe', 1)).toBe(1);
  });
});

describe('wordsOf / buildVocabulary', () => {
  it('strips markup and lower-cases', () => {
    expect(wordsOf('<i>The</i> LORD <w x="1">is</w> my shepherd.')).toEqual(['the', 'lord', 'is', 'my', 'shepherd']);
  });
  it('returns [] for text without words', () => {
    expect(wordsOf('... !!')).toEqual([]);
  });
  it('counts words across texts', () => {
    const v = buildVocabulary(['Love one another', '<b>Love</b> thy neighbour', 'love']);
    expect(v.get('love')).toBe(3);
    expect(v.get('another')).toBe(1);
    expect(v.has('b')).toBe(false);
  });
});

describe('nearWords', () => {
  const vocab = buildVocabulary(['world word words wold sword world', 'would wordy world']);
  it('returns nothing for maxEdits <= 0 or empty term', () => {
    expect(nearWords('world', vocab, 0)).toEqual([]);
    expect(nearWords('', vocab, 2)).toEqual([]);
  });
  it('excludes the term itself and requires the same first letter', () => {
    const words = nearWords('world', vocab, 2).map(n => n.word);
    expect(words).not.toContain('world');
    expect(words).not.toContain('sword');
    expect(words).toContain('word');
  });
  it('sorts by distance, then by count', () => {
    const v = buildVocabulary(['wolds wolds wolds', 'wold', 'worlds', 'worlds', 'wordy']);
    const out = nearWords('world', v, 2);
    const distances = out.map(o => o.distance);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(out[0].distance).toBe(1);
    const ones = out.filter(o => o.distance === 1).map(o => o.word);
    expect(ones).toEqual(['worlds', 'wold']);
  });
  it('is case-insensitive on the term', () => {
    expect(nearWords('WORLD', vocab, 1).map(n => n.word)).toContain('word');
  });
});

describe('suggestCorrection', () => {
  const vocab = buildVocabulary([
    'righteousness exalteth a nation', 'righteousness and judgment', 'Nebuchadnezzar king of Babylon',
    'the armour of God', 'believe the gospel', 'a world of iniquity',
  ]);
  it('returns undefined for a word the vocabulary has', () => {
    expect(suggestCorrection('righteousness', vocab)).toBeUndefined();
    expect(suggestCorrection('Righteousness', vocab)).toBeUndefined();
  });
  it('never corrects stop words or words under four letters', () => {
    expect(suggestCorrection('thou', vocab)).toBeUndefined();
    expect(suggestCorrection('wor', vocab)).toBeUndefined();
    expect(suggestCorrection('gof', vocab)).toBeUndefined();
  });
  it('corrects misspellings by length-scaled distance', () => {
    expect(suggestCorrection('rightousness', vocab)).toBe('righteousness');
    expect(suggestCorrection('nebuchadnezar', vocab)).toBe('nebuchadnezzar');
    expect(suggestCorrection('armor', vocab)).toBe('armour');
    expect(suggestCorrection('beleive', vocab)).toBe('believe');
    expect(suggestCorrection('wrold', vocab)).toBe('world');
  });
  it('breaks ties by frequency', () => {
    const v = buildVocabulary(['grace grace grace', 'grape']);
    expect(suggestCorrection('grade', v)).toBe('grace');
    const v2 = buildVocabulary(['grace', 'grape grape']);
    expect(suggestCorrection('grade', v2)).toBe('grape');
  });
  it('returns undefined when no candidate is close enough or shares the first letter', () => {
    expect(suggestCorrection('zzzzzzzz', vocab)).toBeUndefined();
    expect(suggestCorrection('xorld', vocab)).toBeUndefined();
    expect(suggestCorrection('rigteous', buildVocabulary(['holy']))).toBeUndefined();
  });
});
