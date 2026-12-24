import { useEffect, useRef } from 'react';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import { useTextSettingsStore, type PaneType } from '../stores/useTextSettingsStore';

/** Same range as the Typography slider. */
export const BIBLE_FONT_MIN = 12;
export const BIBLE_FONT_MAX = 48;
/** Same range as the Typography "study text" slider, which Commentary, Dictionary and Books follow. */
export const STUDY_FONT_MIN = 12;
export const STUDY_FONT_MAX = 36;

/** The size range a pane's text can take. */
export function paneFontRange(pane: PaneType): { min: number; max: number } {
  return pane === 'bible'
    ? { min: BIBLE_FONT_MIN, max: BIBLE_FONT_MAX }
    : { min: STUDY_FONT_MIN, max: STUDY_FONT_MAX };
}

/** One notch per this many ms, so a trackpad pinch (a burst of ctrl+wheel events) is not a runaway. */
const STEP_INTERVAL_MS = 60;

/**
 * Ctrl + mouse wheel over the Bible text changes the Bible text size (not the window zoom).
 *
 * Wheel up grows, wheel down shrinks, one point per notch, within 12-48. The listener is native and
 * non-passive because React's synthetic wheel handlers are passive: without `preventDefault()` Chromium
 * would zoom the whole page as well.
 *
 * Which setting changes: Preferences > Fonts' typography Bible size, so every non-customized pane follows. If the
 * Bible pane has already been customized in Preferences > Fonts, that override wins on screen, so the
 * override is changed instead (it is already detached, so nothing new is detached).
 */
export function stepBibleFontSize(direction: 1 | -1): void {
  stepPaneFontSize('bible', direction);
}

/** One point larger or smaller for a pane's text, within its range. */
export function stepPaneFontSize(pane: PaneType, direction: 1 | -1): void {
  const current = useTextSettingsStore.getState().getSettings(pane).fontSize; // allow-getstate: event handler - reads the live size, no subscription
  const { min, max } = paneFontRange(pane);
  const next = Math.min(max, Math.max(min, Math.round(current) + direction));
  if (next === current) return;
  updatePaneText(pane, { fontSize: next });
}

/**
 * Change the Bible pane's text size or line height wherever it is actually set: the Bible pane's own
 * override when Preferences > Fonts has customized it, otherwise Preferences > Fonts' typography Bible values.
 * Shared by Ctrl + wheel and the Bible toolbar's settings panel, so neither detaches the pane from
 * Typography as a side effect.
 */
export function updateBibleText(values: { fontSize?: number; lineHeight?: number }): void {
  updatePaneText('bible', values);
}

/**
 * The same for any reading pane. Commentary, Dictionary and Books follow Typography's study text
 * size together, so an un-customized one changes that shared size (as the Bible pane changes the
 * Bible size) rather than detaching itself from Typography.
 */
export function updatePaneText(pane: PaneType, values: { fontSize?: number; lineHeight?: number }): void {
  const text = useTextSettingsStore.getState(); // allow-getstate: event handler
  if (text.customized[pane]) {
    text.updateSettings(pane, values);
    return;
  }
  const bible = pane === 'bible';
  usePreferencesStore.getState().setTypography({ // allow-getstate: event handler
    ...(values.fontSize !== undefined ? { [bible ? 'bibleFontSize' : 'studyFontSize']: values.fontSize } : {}),
    ...(values.lineHeight !== undefined ? { [bible ? 'bibleLineHeight' : 'studyLineHeight']: values.lineHeight } : {}),
  });
}

export function useCtrlWheelBibleSize(containerRef: React.RefObject<HTMLElement | null>): void {
  useCtrlWheelPaneSize(containerRef, 'bible');
}

/** Ctrl + mouse wheel over a pane's text changes that pane's text size (see `stepPaneFontSize`). */
export function useCtrlWheelPaneSize(containerRef: React.RefObject<HTMLElement | null>, pane: PaneType): void {
  const lastRef = useRef(-Infinity);
  // No dependency list: the container can mount after the first render (loading states), so the ref is
  // read after every commit. Re-attaching a listener is cheap; the throttle clock lives in a ref.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (e.deltaY === 0) return;
      const now = performance.now();
      if (now - lastRef.current < STEP_INTERVAL_MS) return;
      lastRef.current = now;
      stepPaneFontSize(pane, e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });
}

/** Which pane a `.pane-content-*` text area belongs to. */
const PANE_CONTENT_SELECTOR = '.pane-content-commentary, .pane-content-dictionary, .pane-content-book';

function paneOfContent(el: Element): PaneType {
  if (el.classList.contains('pane-content-dictionary')) return 'dictionary';
  if (el.classList.contains('pane-content-book')) return 'book';
  return 'commentary';
}

/**
 * Ctrl + mouse wheel over Commentary, Dictionary or Books text changes that pane's text size,
 * as it does over the Bible text. One document-level listener serves every such text area (each
 * pane has docked, single-module and pop-out variants) instead of one per component.
 */
export function useCtrlWheelReadingPaneSize(): void {
  const lastRef = useRef(-Infinity);
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !(e.target instanceof Element)) return;
      const content = e.target.closest(PANE_CONTENT_SELECTOR);
      if (!content) return;
      e.preventDefault();
      if (e.deltaY === 0) return;
      const now = performance.now();
      if (now - lastRef.current < STEP_INTERVAL_MS) return;
      lastRef.current = now;
      stepPaneFontSize(paneOfContent(content), e.deltaY < 0 ? 1 : -1);
    };
    document.addEventListener('wheel', onWheel, { passive: false });
    return () => document.removeEventListener('wheel', onWheel);
  }, []);
}
