/**
 * Installed Bibles' languages (task 0244): loading the module manifest also
 * loads the reference-engine data for their `language_code`s.
 */
import { describe, expect, it, vi } from 'vitest';
import { loadedReferenceLocaleFor } from '@bible/core/browser';
import { moduleStore } from './moduleStore';
import { loadInstalledReferenceLocales } from '../i18n';

describe('reference data for installed Bible languages', () => {
  it('loadManifest triggers the load for the Bible modules\' languages', async () => {
    const provider = {
      getAvailableModules: vi.fn().mockResolvedValue([
        { type: 'bible', abbreviation: 'SYN', language_code: 'ru' },
        { type: 'bible', abbreviation: 'ARC', language_code: 'pt' },
        { type: 'commentary', abbreviation: 'X', language_code: 'es' },
      ]),
      getBooks: vi.fn().mockResolvedValue([]),
      getModuleSections: vi.fn().mockResolvedValue(null),
    };
    moduleStore.init(provider as never);
    await moduleStore.loadManifest();
    // Fire-and-forget: it settles shortly after the manifest does.
    await vi.waitFor(() => {
      expect(loadedReferenceLocaleFor('ru')).toBe('ru');
      expect(loadedReferenceLocaleFor('pt')).toBe('pt-BR');
    });
    // The commentary's language is not an installed Bible language.
    expect(loadedReferenceLocaleFor('es')).toBeUndefined();
    expect(moduleStore.loaded).toBe(true);
  });

  it('loadInstalledReferenceLocales resolves pt/ru/zh to their data tags and skips blanks', async () => {
    const loaded = await loadInstalledReferenceLocales(['pt', 'ru', 'zh', '', undefined, null, 'pt']);
    expect(loaded).toEqual(expect.arrayContaining(['pt-BR', 'ru', 'zh-Hans']));
    expect(loadedReferenceLocaleFor('pt')).toBe('pt-BR');
    expect(await loadInstalledReferenceLocales([])).toEqual([]);
    expect(await loadInstalledReferenceLocales(['zz-unknown'])).toEqual([]);
  });
});
