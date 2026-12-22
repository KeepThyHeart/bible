/**
 * useLocalizer.ts
 *
 * Web's equivalent of desktop's `useI18n()` `localizer` field: the active
 * locale's `Localizer` (locale-aware number/date formatting, collation and
 * case-folding), bound to whatever i18next's current language is. Use this
 * instead of bare `.toLocaleString()` / `.toLocaleDateString()` / `.toFixed()`
 * for anything shown to the user, so it follows the app's chosen UI locale
 * rather than the OS locale.
 */

import { useEffect, useMemo, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { extraReferenceLocalesVersion, onExtraReferenceLocalesChanged } from '../referenceLocaleSignal';
import { getLocalizer, onReferenceLocalesChanged, referenceLocalesVersion, type Localizer } from '@bible/core/browser';

export function useLocalizer(): Localizer {
  const { i18n } = useTranslation();
  return useMemo(() => getLocalizer(i18n.language), [i18n.language]);
}

/** Changes when more reference-engine data loads (the UI language's or an installed Bible's); add it to the deps of memoized book-alias tables. */
export function useReferenceDataVersion(): number {
  const read = () => referenceLocalesVersion() + extraReferenceLocalesVersion();
  const [version, setVersion] = useState(read);
  useEffect(() => {
    setVersion(read());
    const offCore = onReferenceLocalesChanged(() => setVersion(read()));
    const offExtra = onExtraReferenceLocalesChanged(() => setVersion(read()));
    return () => {
      offCore();
      offExtra();
    };
  }, []);
  return version;
}
