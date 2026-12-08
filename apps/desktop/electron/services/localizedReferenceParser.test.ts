import { afterEach, describe, it, expect } from 'vitest';
import { ensureReferenceLocales, getIndexingReferenceParser, getLocalizedReferenceParser, setExtraReferenceLocales } from './localizedReferenceParser';
import { setMainLocale } from './MainI18n';
import { setMainReferenceNumberingPref } from './mainReferenceNumbering';

describe('getLocalizedReferenceParser (main process)', () => {
  it('returns a working parser for en that parses "John 3:16"', () => {
    const parser = getLocalizedReferenceParser('en');
    const parsed = parser.parse('John 3:16');
    expect(parsed.isValid).toBe(true);
    expect(parsed.book).toBe(43);
    expect(parsed.chapter).toBe(3);
    expect(parsed.verse).toBe(16);
  });

  it('falls back to English parsing for an unregistered locale tag', () => {
    // 'es' is deliberately NOT used here: this branch already ships a drafted
    // Spanish referenceParserConfig (see registerBuiltinLocalizers.ts), so
    // 'es' no longer exercises the fallback. 'zz' names no real language and
    // has no registered Localizer, so it always falls through to the
    // Intl-only default with an undefined referenceParserConfig.
    const parser = getLocalizedReferenceParser('zz');
    const parsed = parser.parse('John 3:16');
    expect(parsed.isValid).toBe(true);
    expect(parsed.book).toBe(43);
  });

  it('caches and returns the same instance for the same tag', () => {
    const first = getLocalizedReferenceParser('en');
    const second = getLocalizedReferenceParser('en');
    expect(first).toBe(second);
  });

  it('parses the UI language once its data has loaded, and still accepts English', async () => {
    await ensureReferenceLocales(['zh-Hans', 'es']);
    const zh = getLocalizedReferenceParser('zh-Hans');
    expect(zh.parse('约翰福音3:16').book).toBe(43);
    expect(zh.parse('John 3:16').book).toBe(43);
    expect(zh.format(zh.parse('John 3:16'))).toBe('约翰福音3:16');
    expect(getLocalizedReferenceParser('es').parse('Génesis 1:1').book).toBe(1);
  });

  it('loads pt-BR, ru and zh-Hans data for installed Bibles\' language codes (pt resolves to pt-BR)', async () => {
    setExtraReferenceLocales(['pt', 'ru', 'zh', '', 'pt']);
    const loaded = await ensureReferenceLocales(['pt', 'ru', 'zh']);
    expect(loaded).toEqual(expect.arrayContaining(['pt-BR', 'ru', 'zh-Hans']));
    const parser = getLocalizedReferenceParser('en');
    expect(parser.parse('João 3:16').book).toBe(43);
    expect(parser.parse('Иоанна 3:16').book).toBe(43);
    expect(parser.parse('约翰福音3:16').book).toBe(43);
    expect(parser.parse('John 3:16').book).toBe(43);
    setExtraReferenceLocales([]);
  });
});

describe('getIndexingReferenceParser', () => {
  afterEach(() => {
    setMainLocale('en');
    setMainReferenceNumberingPref('auto');
  });

  it('is the plain localized parser with KJV numbering', () => {
    expect(getIndexingReferenceParser()).toBe(getLocalizedReferenceParser());
  });

  it('converts Synodal references to KJV when the UI is Russian', () => {
    setMainLocale('ru');
    const parser = getIndexingReferenceParser();
    const rom = parser.parse('Romans 14:24');
    expect(rom).toMatchObject({ isValid: true, book: 45, chapter: 16, verse: 25 });
    const ps = parser.parse('Psalms 22:1');
    expect(ps).toMatchObject({ isValid: true, book: 19, chapter: 23, verse: 1 });
    expect(parser.parse('Psalms 151:1').isValid).toBe(false);
    expect(parser.getBookNumber('John')).toBe(43);
  });

  it('stays KJV with the KJV preference', () => {
    setMainLocale('ru');
    setMainReferenceNumberingPref('kjv');
    expect(getIndexingReferenceParser().parse('Psalms 22:1')).toMatchObject({ chapter: 22, verse: 1 });
  });
});
