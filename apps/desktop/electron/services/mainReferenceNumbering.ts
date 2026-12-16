/**
 * Verse numbering in the main process (task 0244, round 2).
 *
 * The renderer owns the `referenceNumbering` preference and reports it through
 * `i18n:setReferenceNumbering`; the UI locale already arrives through
 * `i18n:setLocale`. Main needs both for labels it builds itself (verse-of-the-day)
 * and for reading references out of note prose when it indexes links.
 */
import { effectiveNumbering, type DisplayVersification, type ReferenceNumberingPref } from '@bible/core';
import { getMainLocale } from './MainI18n';

let pref: ReferenceNumberingPref = 'auto';

/** Anything but `'kjv'` means `'auto'`. */
export function setMainReferenceNumberingPref(value: unknown): void {
  pref = value === 'kjv' ? 'kjv' : 'auto';
}

export function getMainReferenceNumberingPref(): ReferenceNumberingPref {
  return pref;
}

/** Synodal when the main-process UI locale is Russian and the preference is not `kjv`. */
export function getMainReferenceNumbering(): DisplayVersification {
  return effectiveNumbering(getMainLocale(), pref);
}
