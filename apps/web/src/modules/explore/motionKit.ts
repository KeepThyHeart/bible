/** Test helper: the browser's reduced-motion setting. With it on, answers keep their Continue button (nothing moves on by itself). */
import { afterEach, beforeEach } from 'vitest';

export function setReducedMotion(on: boolean): void {
  (window as unknown as { matchMedia: unknown }).matchMedia = (q: string) => ({
    matches: on && q.includes('prefers-reduced-motion'), media: q, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  });
}

/** Call at the top of a test file: reduced motion on for each test, the original `matchMedia` back after. */
export function reduceMotionForTests(): void {
  const orig = (window as unknown as { matchMedia?: unknown }).matchMedia;
  beforeEach(() => setReducedMotion(true));
  afterEach(() => { (window as unknown as { matchMedia?: unknown }).matchMedia = orig; });
}
