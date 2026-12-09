import { describe, it, expect } from 'vitest';
import { contentLanguageForUi, moduleLanguageMatches, pickBibleForUiLanguage } from './DefaultBible';

describe('contentLanguageForUi', () => {
  it.each([
    ['es', 'es'],
    ['es-MX', 'es'],
    ['pt-BR', 'pt'],
    ['pt', 'pt'],
    ['ru', 'ru'],
    ['hi', 'hi'],
    ['hi-IN', 'hi'],
    ['zh-Hans', 'zh-Hans'],
    ['zh-CN', 'zh-Hans'],
    ['zh', 'zh-Hans'],
  ])('%s -> %s', (ui, expected) => {
    expect(contentLanguageForUi(ui)).toBe(expected);
  });

  it.each(['en', 'en-US', 'ar', 'he-IL', 'zh-Hant', 'zh-TW', '', undefined, null])('%s has no language default', (ui) => {
    expect(contentLanguageForUi(ui as string | undefined)).toBeUndefined();
  });
});

describe('moduleLanguageMatches', () => {
  it('matches pt content for pt, ignores a region', () => {
    expect(moduleLanguageMatches('pt', 'pt')).toBe(true);
    expect(moduleLanguageMatches('pt-BR', 'pt')).toBe(true);
    expect(moduleLanguageMatches('es', 'pt')).toBe(false);
  });
  it('matches only Simplified Chinese for zh-Hans', () => {
    expect(moduleLanguageMatches('zh-Hans', 'zh-Hans')).toBe(true);
    expect(moduleLanguageMatches('zh', 'zh-Hans')).toBe(true);
    expect(moduleLanguageMatches('zh-Hant', 'zh-Hans')).toBe(false);
  });
  it('is false without a language code', () => {
    expect(moduleLanguageMatches(undefined, 'es')).toBe(false);
    expect(moduleLanguageMatches('', 'es')).toBe(false);
  });
});

describe('pickBibleForUiLanguage', () => {
  const installed = [
    { abbreviation: 'KJV', language_code: 'en' },
    { abbreviation: 'Synodal', language_code: 'ru' },
    { abbreviation: 'Almeida', language_code: 'pt' },
    { abbreviation: 'CUV', language_code: 'zh-Hans' },
    { abbreviation: 'RV1909', language_code: 'es' },
    { abbreviation: 'RV2', language_code: 'es' },
  ];
  it('picks the first installed Bible in the UI language', () => {
    expect(pickBibleForUiLanguage(installed, 'es')).toBe('RV1909');
    expect(pickBibleForUiLanguage(installed, 'pt-BR')).toBe('Almeida');
    expect(pickBibleForUiLanguage(installed, 'ru')).toBe('Synodal');
    expect(pickBibleForUiLanguage(installed, 'zh-Hans')).toBe('CUV');
  });
  it('is undefined for English UI or when no such Bible is installed', () => {
    expect(pickBibleForUiLanguage(installed, 'en')).toBeUndefined();
    expect(pickBibleForUiLanguage([{ abbreviation: 'KJV', language_code: 'en' }], 'ru')).toBeUndefined();
    expect(pickBibleForUiLanguage([], 'ru')).toBeUndefined();
  });
});
