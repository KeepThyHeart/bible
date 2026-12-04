import { describe, it, expect } from 'vitest';
import { isLikelyNonEnglishQuery, COMMON_ENGLISH_WORDS } from './englishQuery';

describe('isLikelyNonEnglishQuery', () => {
  it.each([
    ['Dios es amor', 'es'],
    ['перестань бояться', 'ru'],
    ['神爱世人', 'zh-Hans'],
    ['الله محبة', 'ar'],
    ['אהבת אלוהים', 'he-IL'],
    ['ईश्वर प्रेम है', 'hi'],
    ['amor de Deus', 'pt-BR'],
  ])('flags %j (UI %s)', (q, ui) => {
    expect(isLikelyNonEnglishQuery(q, ui)).toBe(true);
  });

  it('flags a script with no Latin letters even when the UI is English', () => {
    expect(isLikelyNonEnglishQuery('перестань бояться', 'en')).toBe(true);
    expect(isLikelyNonEnglishQuery('神爱世人', 'en')).toBe(true);
  });

  it('does not flag Latin-script queries when the UI is English', () => {
    expect(isLikelyNonEnglishQuery('Dios es amor', 'en')).toBe(false);
    expect(isLikelyNonEnglishQuery('forgiving those who wrong you', 'en')).toBe(false);
    expect(isLikelyNonEnglishQuery('anything', 'en-GB')).toBe(false);
  });

  it('does not flag English queries in a non-English UI', () => {
    expect(isLikelyNonEnglishQuery('what does the Bible say about fear', 'es')).toBe(false);
    expect(isLikelyNonEnglishQuery('God is love', 'ru')).toBe(false);
    expect(isLikelyNonEnglishQuery('Forgiveness', 'pt-BR')).toBe(false);
  });

  it('does not flag queries without letters', () => {
    expect(isLikelyNonEnglishQuery('', 'ru')).toBe(false);
    expect(isLikelyNonEnglishQuery('  3:16 ', 'es')).toBe(false);
  });

  it('keeps ambiguous Spanish/Portuguese words out of the English list', () => {
    for (const w of ['a', 'me', 'no', 'he', 'in', 'son', 'sin', 'come', 'was', 'die', 'era']) {
      expect(COMMON_ENGLISH_WORDS.has(w), w).toBe(false);
    }
  });
});
