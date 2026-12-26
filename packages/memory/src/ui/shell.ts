/**
 * The app shell (task 0287): the same frame as `@bible/ui` `AppPage` (title row, body), built from the
 * shared `.kth-app-page*` classes so Memory lines up with the other apps. There are no tabs: Home and a
 * list's page are the two roots, and Settings is a dialog opened from the title row.
 *
 * The title row follows the screen. Home (and every opened screen): the "Memory" h1, Settings, and the
 * host's buttons ("Back to Study"). A list page: "Back to all lists", then a breadcrumb "Memory > {list}"
 * whose last part is the h1, with Options and Settings (no "Back to Study"). The shell is built once per
 * mount; every screen, practice and recite included, is drawn inside its body.
 */

import { append, button, clear, el } from './dom';
import type { PanelHost } from './host';
import { tr } from './i18n';
import './styles/shell.css';

export const TAB_PANEL_ID = 'sm-tabpanel';

/** A button the host puts at the end of the title row (desktop: "Back to Study"). */
export interface ShellAction {
  label: string;
  onClick(): void;
}

export interface ShellOptions {
  /** The page heading; default "Memory". */
  title?: string;
  actions?: readonly ShellAction[];
  /** Opens the Settings dialog. */
  onSettings?: () => void;
}

/** What the title row shows. */
export type ShellHeader =
  | { kind: 'home' }
  | { kind: 'list'; name: string; options: HTMLElement | null; onBack(): void };

export interface Shell {
  /** `div.kth-app-page`: the scroller. */
  readonly root: HTMLElement;
  /** The body every screen is drawn into. */
  readonly panel: HTMLElement;
  /** The title row for the current screen; returns the element that takes focus on arrival (the h1). */
  setHeader(header: ShellHeader): HTMLElement;
  /** The h1 now showing. */
  heading(): HTMLElement;
  /** Replaces the body's content; null leaves it empty and `aria-busy` (data still loading). */
  setContent(content: HTMLElement | null): void;
}

export function createShell(host: PanelHost, options: ShellOptions = {}): Shell {
  const title = options.title ?? tr('memory.ui.shell.title', 'Memory');
  const hostActions = (): HTMLElement[] => (options.actions ?? []).map((a) => button(a.label, () => a.onClick(), { class: 'kth-btn' }));
  const settingsButton = (): HTMLElement =>
    button(tr('memory.ui.shell.settings', 'Settings'), () => options.onSettings?.(), { class: 'kth-btn sm-shell-settings' });

  const headerEl = el('div', { class: 'kth-app-page__header sm-shell-header' });
  const panel = el('div', { id: TAB_PANEL_ID, class: 'kth-app-page__body sm-shell-panel' });
  const root = el('div', { class: 'kth-app-page sm-shell' }, [el('div', { class: 'kth-app-page__column' }, [headerEl, panel])]);

  let h1: HTMLElement = el('h1');

  function setHeader(header: ShellHeader): HTMLElement {
    clear(headerEl);
    headerEl.dataset.kind = header.kind;
    if (header.kind === 'home') {
      // tabindex -1: the host moves focus here when the app opens.
      h1 = el('h1', { class: 'kth-app-page__title', text: title, attrs: { tabindex: '-1' } });
      const actions = el('div', { class: 'kth-app-page__actions' });
      append(actions, [settingsButton(), ...hostActions()]);
      append(headerEl, [h1, actions]);
      return h1;
    }
    const back = button('', () => header.onBack(), { class: 'kth-btn sm-shell-back' });
    // The arrow is its own mirrored span, so it points toward the start edge in right-to-left.
    back.append(el('span', { class: 'sm-arrow', text: '\u2190', attrs: { 'aria-hidden': 'true' } }), ' ', tr('memory.ui.shell.backToLists', 'Back to all lists'));
    h1 = el('h1', { class: 'sm-shell-crumb-current kth-app-page__title', text: header.name, attrs: { tabindex: '-1' } });
    const crumbs = el('nav', { class: 'sm-shell-crumbs', attrs: { 'aria-label': tr('memory.ui.shell.breadcrumb', 'Breadcrumb') } }, [
      el('ol', { class: 'sm-shell-crumb-list' }, [
        el('li', {}, [button(title, () => header.onBack(), { class: 'sm-shell-crumb-link' })]),
        el('li', { class: 'sm-shell-crumb-sep', attrs: { 'aria-hidden': 'true' }, text: '\u203a' }),
        el('li', { attrs: { 'aria-current': 'page' } }, [h1]),
      ]),
    ]);
    const actions = el('div', { class: 'kth-app-page__actions' });
    append(actions, [header.options, settingsButton()]);
    append(headerEl, [back, el('div', { class: 'sm-shell-crumb-row' }, [crumbs, actions])]);
    return h1;
  }

  function setContent(content: HTMLElement | null): void {
    clear(panel);
    if (content === null) panel.setAttribute('aria-busy', 'true');
    else {
      panel.removeAttribute('aria-busy');
      panel.appendChild(content);
    }
  }

  setHeader({ kind: 'home' });
  void host;
  return { root, panel, setHeader, heading: () => h1, setContent };
}

/**
 * Header of an opened screen: a close button, the title (the screen's h2, which
 * receives focus on arrival), and optional meta text and "..." menu.
 */
export function focusedHeader(opts: {
  title: string;
  /** Omit for a screen with its own back button (the verse page): no close button. */
  onClose?: () => void;
  closeLabel?: string;
  menu?: HTMLElement;
  meta?: HTMLElement;
}): HTMLElement {
  const closeLabel = opts.closeLabel ?? tr('memory.ui.shell.close', 'Close');
  return el('header', { class: 'sm-focused-head' }, [
    opts.onClose
      ? button('×', opts.onClose, {
          class: 'sm-btn sm-btn-quiet sm-btn-small sm-focused-close',
          title: closeLabel,
          attrs: { 'aria-label': closeLabel },
        })
      : null,
    el('h2', { class: 'sm-screen-title sm-focused-title', text: opts.title, attrs: { tabindex: '-1' } }),
    opts.meta ? el('div', { class: 'sm-focused-meta' }, [opts.meta]) : null,
    opts.menu ?? null,
  ]);
}
