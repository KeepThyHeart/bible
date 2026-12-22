/** English is the only language offered for now. Promote another in its `meta.json`, then add it here. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveSupportedLng, selectableLocaleInfos } from './i18n';
import { ALLOW_DRAFT_LOCALES_KEY } from './utils/draftLocales';
import { pickLocale } from './modules/games/client/shell/standaloneI18n';

const OFFERED = ['en'];

describe('offered languages', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('lists only the offered languages in the picker', () => {
    expect(selectableLocaleInfos('en').map((i) => i.code)).toEqual(OFFERED);
  });

  it('a production build opens in English for a browser set to a draft language', () => {
    vi.stubEnv('DEV', false);
    for (const tag of ['es', 'es-MX', 'he-IL', 'ar', 'pt-PT', 'zh-Hans', 'fr']) expect(resolveSupportedLng(tag)).toBe('en');
    localStorage.setItem(ALLOW_DRAFT_LOCALES_KEY, '1');
    expect(resolveSupportedLng('ar')).toBe('ar');
  });

  it('the standalone games pages follow the same rule', async () => {
    vi.stubGlobal('navigator', { languages: ['es-MX', 'es'] });
    expect(await pickLocale()).toBe('es');
    vi.stubEnv('DEV', false);
    expect(await pickLocale()).toBe('en');
  });
});
