import { useEffect, useRef } from 'react';
import { useBibleStore } from '../stores/useBibleStore';
import { useToastStore } from '../stores/useToastStore';
import { useI18n } from '../contexts/useI18n';
import { hasDevanagariFont, usesDevanagari } from '../utils/devanagariFont';

/**
 * Task 0262: when the Hindi UI or a Devanagari Bible is in use and the system
 * has no Devanagari font, say plainly what to install. Shown once per session
 * (the toast stays until dismissed).
 */
export function useDevanagariFontHint(): void {
  const { t, locale } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const shown = useRef(false);

  const bibleNeedsIt = useBibleStore((s) => {
    const langOf = new Map((s.availableBibles ?? []).map((b) => [b.abbreviation, b.language_code]));
    return Object.values(s.panels ?? {}).some((p) => (p.openTabs ?? []).some((tab: { abbreviation: string }) => usesDevanagari(langOf.get(tab.abbreviation))));
  });
  const needed = usesDevanagari(locale) || bibleNeedsIt;

  useEffect(() => {
    if (!needed || shown.current) return;
    // Let the faces resolve first: a local() face is only known once the page has used it.
    const timer = setTimeout(() => {
      if (shown.current || hasDevanagariFont()) return;
      shown.current = true;
      useToastStore.getState().addToast(tRef.current('devanagariFont.missingHint'), 'warning', 0); // allow-getstate: one-shot hint
    }, 1500);
    return () => clearTimeout(timer);
  }, [needed]);
}
