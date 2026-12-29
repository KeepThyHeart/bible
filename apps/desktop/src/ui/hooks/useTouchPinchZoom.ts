import { useEffect } from 'react';

/** The fingers' distance has to change by this factor for one step (about one point of text). */
const STEP_RATIO = 1.05;
/** Just over the 60 ms throttle of the Ctrl + wheel handlers, so none of the steps sent is dropped. */
const STEP_INTERVAL_MS = 65;

/**
 * Two-finger pinch on a touchscreen, sent on as Ctrl + wheel.
 *
 * Chromium reports a touchpad pinch as Ctrl + wheel events, which the text areas already answer
 * (`useCtrlWheelBibleSize`, `useCtrlWheelNotesZoom`). A touchscreen pinch arrives only as touch events
 * (Electron has the built-in visual zoom off), so this turns it into the same Ctrl + wheel steps at the
 * point between the fingers. Anything that zooms on Ctrl + wheel therefore zooms on a pinch.
 *
 * A pinch is taken over only where a Ctrl + wheel handler would act: a zero-delta event is sent first,
 * and the handlers cancel it without changing anything. Elsewhere two-finger scrolling is untouched.
 */
export function installTouchPinchZoom(doc: Document = document): () => void {
  let stopPinch: (() => void) | null = null;

  const onTouchStart = (e: TouchEvent): void => {
    stopPinch?.();
    if (e.touches.length !== 2) return;
    let last = measure(e.touches);
    if (last.distance === 0 || !sendCtrlWheel(doc, last, 0)) return;
    if (e.cancelable) e.preventDefault();

    let lastStepAt = -Infinity;
    const onMove = (move: TouchEvent): void => {
      if (move.touches.length !== 2) return;
      if (move.cancelable) move.preventDefault(); // or the text scrolls under the pinch
      const now = performance.now();
      if (now - lastStepAt < STEP_INTERVAL_MS) return;
      const next = measure(move.touches);
      const ratio = next.distance / last.distance;
      if (ratio < STEP_RATIO && ratio > 1 / STEP_RATIO) return;
      const grow = ratio > 1;
      lastStepAt = now;
      // Move on by one step, not to the current distance: a fast pinch catches up on the next moves.
      last = { ...next, distance: last.distance * (grow ? STEP_RATIO : 1 / STEP_RATIO) };
      sendCtrlWheel(doc, next, grow ? -100 : 100);
    };
    const onEnd = (): void => stopPinch?.();

    // On the touched elements, not the document: touch events keep going to the element a finger
    // landed on, and stop bubbling if the resized text re-renders it away.
    const targets = new Set(Array.from(e.touches, (touch) => touch.target));
    for (const target of targets) {
      target.addEventListener('touchmove', onMove as EventListener, { passive: false });
      target.addEventListener('touchend', onEnd);
      target.addEventListener('touchcancel', onEnd);
    }
    stopPinch = () => {
      stopPinch = null;
      for (const target of targets) {
        target.removeEventListener('touchmove', onMove as EventListener);
        target.removeEventListener('touchend', onEnd);
        target.removeEventListener('touchcancel', onEnd);
      }
    };
  };

  doc.addEventListener('touchstart', onTouchStart, { passive: false });
  return () => {
    stopPinch?.();
    doc.removeEventListener('touchstart', onTouchStart);
  };
}

interface PinchPoint { x: number; y: number; distance: number }

function measure(touches: TouchList): PinchPoint {
  const [a, b] = [touches[0]!, touches[1]!];
  return {
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  };
}

/** Send one Ctrl + wheel event to what is at the point; true when a handler took it. */
function sendCtrlWheel(doc: Document, at: PinchPoint, deltaY: number): boolean {
  const target = doc.elementFromPoint(at.x, at.y);
  if (!target) return false;
  return !target.dispatchEvent(
    new WheelEvent('wheel', { deltaY, ctrlKey: true, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }),
  );
}

/** One per window: the main window and each pop-out. */
export function useTouchPinchZoom(): void {
  useEffect(() => installTouchPinchZoom(), []);
}
