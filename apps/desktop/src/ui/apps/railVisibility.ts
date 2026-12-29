/** Hiding and showing the app rail from its own controls, keeping keyboard focus on what replaces them. */
import { usePreferencesStore } from '../stores/usePreferencesStore';

/** Class of the header's app button, which stands in for a hidden rail. */
export const APP_SWITCH_CLASS = 'app-switch';

/**
 * Set the rail hidden or shown and move focus to its counterpart: the header's app
 * button after hiding, the current app in the rail after showing. For the controls that
 * disappear with the change; the menu and command just set the preference.
 */
export function setRailCollapsedFromControl(collapsed: boolean): void {
  usePreferencesStore.getState().setAppRailCollapsed(collapsed);
  requestAnimationFrame(() => {
    document
      .querySelector<HTMLElement>(collapsed ? `.${APP_SWITCH_CLASS}` : 'nav.app-rail button[tabindex="0"]')
      ?.focus({ preventScroll: true });
  });
}
