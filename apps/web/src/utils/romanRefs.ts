import { useSyncExternalStore } from 'preact/compat';
import { webSettings } from '../stores/settingsRegistry';

/** Whether references written with Roman-numeral chapters ("Luke xviii. 11") are linked (Settings > Text). Default on. */
export function romanNumeralRefsEnabled(): boolean {
  return webSettings.get('linkRomanNumeralRefs') !== false;
}

/** The setting, re-rendering the component when it changes. */
export function useRomanNumeralRefs(): boolean {
  return useSyncExternalStore(webSettings.subscribe, romanNumeralRefsEnabled);
}
