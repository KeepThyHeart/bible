/**
 * Counts this window's scroll input for a while after the computer wakes, to find out why touchpad
 * scrolling can stop after sleep. See `electron/services/ScrollDiagnostics.ts` for how to read it.
 *
 * Nothing is recorded unless the user turned on "Record extra troubleshooting details": the main process
 * drops these counts otherwise.
 *
 * It only listens (passively) and only counts: no text, passage or position is looked at. Outside a
 * watch it does nothing but note the time of the last input.
 */

export type ScrollWatchReason = 'wake' | 'idle' | 'scrollbar';

export interface ScrollCounts {
  seconds: number;
  /** Wheel events that reached the page; a touchpad's two-finger scroll is one of these. */
  wheel: number;
  /** ...with Ctrl held, as the page saw it. */
  ctrl: number;
  /** ...cancelled by the app. */
  blocked: number;
  clicks: number;
  /** Presses on a scrollbar. */
  scrollbar: number;
}

export interface ScrollDiagnosticsBridge {
  onWake(handler: () => void): () => void;
  start(reason: ScrollWatchReason): void;
  /** The counts so far; `done` when the watch is over. */
  report(counts: ScrollCounts, done: boolean): void;
}

/** No input for this long is treated like a wake: Windows does not always announce one. */
export const IDLE_MS = 30 * 60_000;
/** How long a window counts, from the first input after the wake. */
export const WATCH_MS = 2 * 60_000;
/** How often the counts so far are passed on, so closing the app mid-watch does not lose them. */
export const INTERIM_MS = 5_000;

/** A press in the strip between an element's content and its edge, where its scrollbar is. */
function isScrollbarPress(e: PointerEvent): boolean {
  const el = e.target;
  if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight) return false;
  const bar = el.offsetWidth - el.clientLeft * 2 - el.clientWidth;
  if (bar <= 0) return false;
  const x = e.clientX - el.getBoundingClientRect().left - el.clientLeft;
  // The scrollbar is on the left in right-to-left text.
  return getComputedStyle(el).direction === 'rtl' ? x < bar : x >= el.clientWidth;
}

export function installScrollDiagnostics(bridge: ScrollDiagnosticsBridge | undefined): () => void {
  if (!bridge) return () => undefined;
  let counts: ScrollCounts | null = null;
  let startedAt = 0;
  let timer: number | undefined;
  let lastInput = Date.now();
  let lastScrollbarWatch = -Infinity;

  const begin = (reason: ScrollWatchReason): void => {
    window.clearInterval(timer);
    timer = undefined;
    counts = { seconds: 0, wheel: 0, ctrl: 0, blocked: 0, clicks: 0, scrollbar: 0 };
    bridge.start(reason);
  };

  const pass = (): void => {
    if (!counts) return;
    const elapsed = Date.now() - startedAt;
    const done = elapsed >= WATCH_MS;
    bridge.report({ ...counts, seconds: elapsed / 1000 }, done);
    if (!done) return;
    window.clearInterval(timer);
    timer = undefined;
    counts = null;
  };

  /** Any input by the reader: notices the end of a long idle, and starts a waiting watch's clock. */
  const onInput = (): void => {
    const now = Date.now();
    if (!counts && now - lastInput >= IDLE_MS) begin('idle');
    lastInput = now;
    if (counts && timer === undefined) {
      startedAt = now;
      timer = window.setInterval(pass, INTERIM_MS);
    }
  };

  const onWheel = (e: WheelEvent): void => {
    if (!e.isTrusted) return; // a touchscreen pinch, sent on as Ctrl + wheel by useTouchPinchZoom
    onInput();
    const current = counts;
    if (!current) return;
    current.wheel++;
    if (e.ctrlKey) current.ctrl++;
    // Once every other listener has had the event.
    window.setTimeout(() => { if (e.defaultPrevented) current.blocked++; }, 0);
  };

  const onPointerDown = (e: PointerEvent): void => {
    const onBar = isScrollbarPress(e);
    // Reaching for the scrollbar is what a reader does when scrolling has failed without a wake.
    if (onBar && !counts && Date.now() - lastScrollbarWatch >= IDLE_MS) {
      lastScrollbarWatch = Date.now();
      begin('scrollbar');
    }
    onInput();
    if (!counts) return;
    counts.clicks++;
    if (onBar) counts.scrollbar++;
  };

  // Capture on the window: seen even where a pane stops the event. Passive: can never block scrolling.
  const options = { capture: true, passive: true } as const;
  window.addEventListener('wheel', onWheel, options);
  window.addEventListener('pointerdown', onPointerDown, options);
  window.addEventListener('pointermove', onInput, options);
  window.addEventListener('keydown', onInput, options);
  const offWake = bridge.onWake(() => begin('wake'));

  return () => {
    window.clearInterval(timer);
    offWake();
    window.removeEventListener('wheel', onWheel, options);
    window.removeEventListener('pointerdown', onPointerDown, options);
    window.removeEventListener('pointermove', onInput, options);
    window.removeEventListener('keydown', onInput, options);
  };
}
