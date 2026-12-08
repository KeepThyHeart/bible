// preact/hooks, not preact/compat: importing compat app-wide changes how plain <select> change events fire.
import { useEffect, useState } from 'preact/hooks';
import { effectiveNumbering, fromDisplayRanges } from '@bible/core/browser';
import type { DisplayVersification, ReferenceRange } from '@bible/core/browser';
// The global i18next instance (configured by ../i18n at startup); importing ../i18n here would pull react-i18next into every label formatter.
import i18n from 'i18next';
import { webSettings } from '../stores/settingsRegistry';

/**
 * The one app-wide reference numbering: Synodal for a Russian UI unless the user chose KJV
 * (`referenceNumbering` web setting), otherwise KJV. Applies to every pane.
 */
let override: DisplayVersification | null = null;

export function getReferenceNumbering(): DisplayVersification {
  if (override) return override;
  return effectiveNumbering(i18n.language, String(webSettings.get('referenceNumbering')));
}

/** Test seam: force a numbering (null restores the real one). */
export function setReferenceNumberingForTests(v: DisplayVersification | null): void {
  override = v;
}

/** Calls `cb` with the new numbering whenever the effective numbering actually changes. Returns the unsubscribe. */
export function onReferenceNumberingChange(cb: (v: DisplayVersification) => void): () => void {
  let last = getReferenceNumbering();
  const check = () => {
    const next = getReferenceNumbering();
    if (next === last) return;
    last = next;
    cb(next);
  };
  const offSettings = webSettings.subscribe(check);
  i18n.on('languageChanged', check);
  return () => {
    offSettings();
    i18n.off('languageChanged', check);
  };
}

/** Re-renders the component when the effective numbering changes. */
export function useReferenceNumbering(): DisplayVersification {
  const [numbering, setNumbering] = useState(getReferenceNumbering);
  useEffect(() => {
    setNumbering(getReferenceNumbering());
    return onReferenceNumberingChange(setNumbering);
  }, []);
  return numbering;
}

/** Display-numbered ranges -> KJV ranges (identity for kjv). */
export function kjvRanges(ranges: ReferenceRange[], v: DisplayVersification = getReferenceNumbering()): ReferenceRange[] {
  return fromDisplayRanges(ranges, v);
}
