// Test helper: a real `t` over the English Explore catalog (ICU plurals), so tests check the exact sentences.
import i18next from 'i18next';
import ICU from 'i18next-icu';
import explore from '../../locales/en/explore.json';

export async function englishT(lng = 'en'): Promise<(key: string, options?: Record<string, unknown>) => string> {
  const inst = i18next.createInstance();
  await inst.use(ICU).init({ lng, fallbackLng: 'en', resources: { en: { translation: explore }, [lng]: { translation: lng === 'en' ? explore : {} } }, interpolation: { escapeValue: false } });
  return (key, options) => inst.t(key, options) as string;
}
