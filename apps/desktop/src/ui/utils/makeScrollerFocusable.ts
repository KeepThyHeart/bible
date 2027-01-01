/**
 * Lets a click on a pane's text put focus on the text's own scroll area, so Page Down, Space, Home, End
 * and the arrow keys scroll it.
 *
 * A click focuses the nearest focusable ancestor. In a docked pane that was dockview's
 * `.dv-content-container`, which is outside the scroll area, so those keys had nothing to scroll.
 * Call it on mousedown, before the browser moves focus. Buttons, links and editors inside the scroll
 * area are nearer, so they still take focus themselves.
 */
export function makeScrollerFocusable(target: EventTarget | null): void {
  let el = target instanceof Element ? target : null;
  for (; el && !el.classList.contains('dv-content-container'); el = el.parentElement) {
    if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight) continue;
    const { overflowY } = getComputedStyle(el);
    if (overflowY !== 'auto' && overflowY !== 'scroll') continue;
    // -1: focusable by a click, but not an extra Tab stop.
    if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
    return;
  }
}
