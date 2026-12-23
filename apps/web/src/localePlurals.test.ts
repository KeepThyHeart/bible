/**
 * Wave-1 catalogs (task 0244): pt-BR and ru register by folder alone, and
 * their ICU plural clauses resolve with the language's own CLDR categories
 * (Russian one/few/many/other, via Intl.PluralRules inside intl-messageformat).
 */
import { describe, expect, it } from 'vitest';
import i18n, { availableLocaleInfos, ensureLocaleLoaded, loadNamespace, resolveSupportedLng } from './i18n';

describe('wave-1 locales', () => {
  // English is the only language offered for now (2026-12-21): both are registered, as drafts.
  it('registers pt-BR and ru (as drafts for now)', () => {
    const infos = availableLocaleInfos();
    expect(infos.find((i) => i.code === 'pt-BR')?.status).toBe('draft');
    expect(infos.find((i) => i.code === 'ru')?.status).toBe('draft');
    expect(infos.find((i) => i.code === 'ru')?.nativeName).toBe('Русский');
  });

  it('resolves pt and pt-PT to pt-BR and ru-UA to ru', () => {
    expect(resolveSupportedLng('pt')).toBe('pt-BR');
    expect(resolveSupportedLng('pt-PT')).toBe('pt-BR');
    expect(resolveSupportedLng('ru-UA')).toBe('ru');
  });

  it('resolves Russian plural categories one/few/many/other', async () => {
    await ensureLocaleLoaded('ru');
    const t = (count: number) => i18n.t('search.results', { count, lng: 'ru' });
    expect(t(1)).toBe('1 результат');
    expect(t(2)).toBe('2 результата');
    expect(t(5)).toBe('5 результатов');
    expect(t(11)).toBe('11 результатов');
    expect(t(21)).toBe('21 результат');
    expect(t(22)).toBe('22 результата');
    expect(t(25)).toBe('25 результатов');
    expect(t(100)).toBe('100 результатов');
    expect(t(1.5)).toBe('1,5 результата');
  });

  it('resolves a second Russian plural key and a pt-BR one', async () => {
    await ensureLocaleLoaded('ru');
    await ensureLocaleLoaded('pt-BR');
    await loadNamespace('audio', 'ru');
    expect(i18n.t('audio.settings.storageChapters', { count: 3, size: '1 МБ', lng: 'ru' })).toContain('3 главы');
    expect(i18n.t('audio.settings.storageChapters', { count: 5, size: '1 МБ', lng: 'ru' })).toContain('5 глав');
    expect(i18n.t('search.results', { count: 1, lng: 'pt-BR' })).toBe('1 resultado');
    expect(i18n.t('search.results', { count: 2, lng: 'pt-BR' })).toBe('2 resultados');
  });

  it('uses the shared core book names', async () => {
    await ensureLocaleLoaded('ru');
    await ensureLocaleLoaded('pt-BR');
    expect(i18n.t('1', { ns: 'books', lng: 'ru' })).toBe('Бытие');
    expect(i18n.t('1', { ns: 'books', lng: 'pt-BR' })).toBe('Gênesis');
  });
});
