import { describe, it, expect } from 'vitest';
import { foldDevanagari, devanagariDigitsToLatin, foldDevanagariWithMap } from './devanagari';
import { hindiStem, getStemmer } from './stemmers';
import { foldWord } from './normalize';

describe('foldDevanagari', () => {
  it('folds nukta forms to the base letter', () => {
    expect(foldDevanagari('क़')).toBe('क');
    expect(foldDevanagari('क़')).toBe('क');
    expect(foldDevanagari('ज़')).toBe('ज');
    expect(foldDevanagari('फ़')).toBe('फ');
    expect(foldDevanagari('ड़ढ़')).toBe('डढ');
    expect(foldDevanagari('ऩऱऴ')).toBe('नरळ');
  });
  it('folds chandrabindu to anusvara and drops ZWJ/ZWNJ', () => {
    expect(foldDevanagari('आँख')).toBe('आंख');
    expect(foldDevanagari('क्‍ष')).toBe('क्ष');
    expect(foldDevanagari('क्‌ष')).toBe('क्ष');
  });
  it('leaves other scripts alone', () => {
    expect(foldDevanagari('Amor é vida')).toBe('Amor é vida');
    expect(foldDevanagari('می‌روم')).toBe('می‌روم'.replace('‌', '')); // no Devanagari: only ZWNJ is dropped
  });
  it('maps folded offsets back to the original', () => {
    const { text, origin } = foldDevanagariWithMap('ज़िन');
    expect(text).toBe('जिन');
    expect(origin).toEqual([0, 2, 3, 4]);
  });
  it('turns Devanagari digits into Latin ones', () => {
    expect(devanagariDigitsToLatin('०१२३४५६७८९ ३:१६')).toBe('0123456789 3:16');
  });
  it('the shared foldWord keeps vowel signs for Devanagari but still strips Latin accents', () => {
    expect(foldWord('प्रेम')).toBe('प्रेम');
    expect(foldWord('ज़िंदगी')).toBe('जिंदगी');
    expect(foldWord('Él')).toBe('el');
  });
});

describe('Snowball Hindi stemmer', () => {
  const stem = getStemmer('hi')!;
  it('is registered for hi and hin', () => {
    expect(stem).toBe(hindiStem);
    expect(getStemmer('hin')).toBe(hindiStem);
  });
  it('strips inflection: masculine nouns, plurals, verbs', () => {
    expect(stem('लड़का')).toBe('लडक');
    expect(stem('लड़के')).toBe('लडक');
    expect(stem('लड़कों')).toBe('लडक');
    expect(stem('लड़कियाँ')).toBe('लडक');
    expect(stem('करता')).toBe('कर'); // ता after a consonant
    expect(stem('करेगा')).toBe('कर');
    expect(stem('जाएंगे')).toBe('ज');
  });
  it('keeps at least one character and leaves bare words alone', () => {
    expect(stem('का')).toBe('क');
    expect(stem('क')).toBe('क');
    expect(stem('जगत')).toBe('जगत');
    expect(stem('abc')).toBe('abc');
  });
  it('nukta and chandrabindu variants stem alike', () => {
    expect(stem('फ़सलें')).toBe(stem('फसलें'));
    expect(stem('आँखों')).toBe(stem('आंखों'));
  });
});
