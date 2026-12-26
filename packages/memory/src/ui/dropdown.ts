/**
 * Small popovers for the Home screen (task 0287): a trigger button and a panel below it, as a
 * `role="menu"` (Options, how long) or a `role="dialog"` (the Custom practice panel).
 *
 * The panel opens at the trigger's start edge (or end edge with `align: 'end'`); logical properties only,
 * so it mirrors in right-to-left. Escape closes it and gives focus back to the trigger; Escape is
 * stopped there, so a page-level Escape handler never also leaves the page. Clicking outside closes it.
 * Content is built fresh each time it opens.
 */

import { attachMenuKeys } from './components';
import { button, el, focusQuietly } from './dom';

export interface DropdownItem {
  label: string;
  onClick: () => void;
  /** A radio-style item (the current choice has `checked`). */
  checked?: boolean;
  disabled?: boolean;
}

export interface Dropdown {
  /** `span.sm-dd`: the trigger and its panel; place this where the control goes. */
  readonly root: HTMLElement;
  readonly trigger: HTMLButtonElement;
  open(): void;
  close(): void;
  isOpen(): boolean;
}

interface Base {
  trigger: HTMLButtonElement;
  align?: 'start' | 'end';
  onClose?: () => void;
}

/** A menu of items; each press closes the menu first, then runs. */
export function menuDropdown(opts: Base & { label: string; items: () => DropdownItem[]; radio?: boolean }): Dropdown {
  return build(opts, 'menu', (panel, api) => {
    const items = opts.items();
    const buttons = items.map((it) =>
      button(
        it.label,
        () => {
          api.close();
          it.onClick();
        },
        {
          class: 'sm-dd-item',
          attrs: {
            role: opts.radio ? 'menuitemradio' : 'menuitem',
            tabindex: '-1',
            ...(opts.radio ? { 'aria-checked': String(it.checked === true) } : {}),
            ...(it.disabled ? { disabled: '' } : {}),
          },
        },
      ),
    );
    panel.setAttribute('aria-label', opts.label);
    for (const b of buttons) panel.appendChild(b);
    const setRoving = (i: number): void => buttons.forEach((b, k) => (b.tabIndex = k === i ? 0 : -1));
    const start = Math.max(0, items.findIndex((it) => it.checked));
    setRoving(start);
    attachMenuKeys(panel, buttons, setRoving, () => api.close(true));
    // Escape closes the menu only; a page-level Escape handler must not also leave the page.
    panel.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') ev.stopPropagation();
    });
    return buttons[start] ?? null;
  });
}

/** A panel with any content (`fill` receives the panel and a `close` function). */
export function panelDropdown(opts: Base & { label: string; fill: (panel: HTMLElement, close: () => void) => HTMLElement | null }): Dropdown {
  return build(opts, 'dialog', (panel, api) => {
    panel.setAttribute('aria-label', opts.label);
    const first = opts.fill(panel, () => api.close(true));
    panel.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        api.close(true);
      }
    });
    return first;
  });
}

function build(
  opts: Base,
  role: 'menu' | 'dialog',
  fill: (panel: HTMLElement, api: { close(refocus?: boolean): void }) => HTMLElement | null,
): Dropdown {
  const { trigger } = opts;
  const root = el('span', { class: 'sm-dd' });
  let panel: HTMLElement | null = null;
  let outside: ((ev: Event) => void) | null = null;

  trigger.setAttribute('aria-haspopup', role);
  trigger.setAttribute('aria-expanded', 'false');
  root.appendChild(trigger);

  function close(refocus = false): void {
    if (!panel) return;
    panel.remove();
    panel = null;
    trigger.setAttribute('aria-expanded', 'false');
    if (outside) {
      trigger.ownerDocument.removeEventListener('pointerdown', outside, true);
      outside = null;
    }
    if (refocus) focusQuietly(trigger);
    opts.onClose?.();
  }

  function open(): void {
    if (panel) return;
    panel = el('div', { class: `sm-dd-panel sm-dd-${role}${opts.align === 'end' ? ' sm-dd-end' : ''}`, attrs: { role } });
    const first = fill(panel, { close });
    root.appendChild(panel);
    trigger.setAttribute('aria-expanded', 'true');
    focusQuietly(first ?? panel);
    outside = (ev: Event): void => {
      if (ev.target instanceof Node && root.contains(ev.target)) return;
      close();
    };
    trigger.ownerDocument.addEventListener('pointerdown', outside, true);
  }

  trigger.addEventListener('click', () => (panel ? close(true) : open()));
  return { root, trigger, open, close: () => close(), isOpen: () => panel !== null };
}
