import { useEffect, useRef, useState } from 'preact/hooks';
import type { Explore } from '@bible/core/browser';

/** Pause after a right first try before the next question comes by itself: all numbers in one place. */
export const AUTO_BASE_MS = 1300;
export const AUTO_PER_WORD_MS = 60;
export const AUTO_MAX_MS = 3000;

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;

/** Words of the finished verse or order the person may want to read before the next question (0: a plain choice). */
export function finishedWords(q: Explore.PlayQuestion): number {
  switch (q.form) {
    case 'blanks': return q.tokens.reduce((n, t) => n + ('blank' in t ? words(q.blanks[t.blank] ?? '') : words(t.text)), 0);
    case 'slips': return words(q.slips.join(' '));
    case 'sequence': return words(q.items.join(' '));
    case 'odd': return words(q.options[q.correct]?.text ?? '');
    case 'match': return words(q.pairs.flat().join(' '));
    case 'sort': return words(q.items.join(' '));
    // A topic's reason shows after a right answer too.
    case 'choice': return q.kind === 'topic' ? words(q.why ?? '') : 0;
    default: return 0;
  }
}

/** How long the right answer stays on screen. */
export function autoPauseMs(q: Explore.PlayQuestion): number {
  const w = finishedWords(q);
  return w === 0 ? AUTO_BASE_MS : Math.min(AUTO_MAX_MS, AUTO_BASE_MS + AUTO_PER_WORD_MS * w);
}

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const dialogOpen = (): boolean => typeof document !== 'undefined' && !!document.querySelector('dialog[open], [role="dialog"], [aria-modal="true"]');

export interface AutoAdvanceOptions {
  /** Identity of the question on screen; a new one starts afresh and can advance once. */
  token: string;
  question: Explore.PlayQuestion | null;
  /** The answer just given; null while the question is open. */
  answer: Explore.PlayAnswer | null;
  /** What Continue does. */
  advance: () => void;
}

/**
 * A right answer on the first try (and not `explain`) moves on by itself after a short pause; a tap, click or
 * Enter/Space in the question area moves on at once. Wrong answers, `explain` and reduced motion keep Continue.
 * Returns `auto` (true while the page should show no Continue) and the ref of the question area.
 */
export function useAutoAdvance({ token, question, answer, advance }: AutoAdvanceOptions) {
  const area = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const [stoppedFor, setStoppedFor] = useState('');
  const fired = useRef('');
  const adv = useRef(advance);
  adv.current = advance;

  const eligible = !!question && !!answer && answer.firstTry && !question.explain && !prefersReducedMotion();
  const auto = eligible && stoppedFor !== token && fired.current !== token;
  const live = useRef({ auto: false, token });
  live.current = { auto, token };

  const fire = () => {
    if (!live.current.auto || fired.current === live.current.token) return;
    fired.current = live.current.token;
    // A press still held now began on the old question: its release must not pick an answer on the new one.
    press.swallow = press.down || press.keys.size > 0;
    adv.current();
  };

  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  // The pause: not while the tab is hidden; cleared on a new question, on leaving and on unmount.
  useEffect(() => {
    if (!auto || hidden || !question) return;
    const id = setTimeout(fire, autoPauseMs(question));
    return () => clearTimeout(id);
  }, [auto, hidden, token]);

  // A dialog or sheet opening stops the automatic change; Continue shows.
  useEffect(() => {
    if (!auto) return;
    const stop = () => { if (dialogOpen()) setStoppedFor(token); };
    stop();
    const mo = new MutationObserver(stop);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'aria-modal', 'role'] });
    return () => mo.disconnect();
  }, [auto, token]);

  // Skip: click (not pointerdown) or Enter/Space, once. The same event goes nowhere else.
  useEffect(() => {
    if (!auto) return;
    const inArea = (e: Event) => !!area.current && e.target instanceof Node && area.current.contains(e.target);
    const onClick = (e: MouseEvent) => {
      if (!inArea(e)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      fire();
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (!inArea(e) && t !== document.body && t !== document.documentElement) return;
      e.preventDefault(); e.stopImmediatePropagation();
      fire();
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('keydown', onKey, true); };
  }, [auto, token]);

  // Tracks what is held, so a press that began before the change does not act after it.
  useEffect(() => {
    const clearSoon = () => { if (press.swallow && !press.down && press.keys.size === 0) setTimeout(() => { if (!press.down && press.keys.size === 0) press.swallow = false; }, PRESS_GRACE_MS); };
    const down = () => { press.down = true; press.swallow = false; };
    const up = () => { press.down = false; clearSoon(); };
    const kd = (e: KeyboardEvent) => {
      if (!e.repeat) { press.keys.add(e.code); press.swallow = false; return; }
      // A key still held from the question before: its repeats are not presses on this one.
      if (press.swallow) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    // The release may go to another window.
    const lost = () => { press.down = false; press.keys.clear(); press.swallow = false; };
    const ku = (e: KeyboardEvent) => { press.keys.delete(e.code); clearSoon(); };
    const click = (e: MouseEvent) => {
      if (!press.swallow) return;
      e.preventDefault(); e.stopImmediatePropagation();
    };
    const opts = { capture: true } as const;
    document.addEventListener('pointerdown', down, opts);
    document.addEventListener('pointerup', up, opts);
    document.addEventListener('pointercancel', up, opts);
    document.addEventListener('keydown', kd, opts);
    document.addEventListener('keyup', ku, opts);
    document.addEventListener('click', click, opts);
    window.addEventListener('blur', lost);
    document.addEventListener('visibilitychange', lost);
    return () => {
      window.removeEventListener('blur', lost); document.removeEventListener('visibilitychange', lost);
      document.removeEventListener('pointerdown', down, opts); document.removeEventListener('pointerup', up, opts);
      document.removeEventListener('pointercancel', up, opts); document.removeEventListener('keydown', kd, opts);
      document.removeEventListener('keyup', ku, opts); document.removeEventListener('click', click, opts);
      press.down = false; press.keys.clear(); press.swallow = false;
    };
  }, []);

  return { auto, area };
}

/** On touch the click comes a moment after the release. */
const PRESS_GRACE_MS = 80;
const press = { down: false, keys: new Set<string>(), swallow: false };
