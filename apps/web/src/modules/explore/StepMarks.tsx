import { useTranslation } from 'react-i18next';
import type { Explore } from '@bible/core/browser';

/** A small solid diamond with the word "Perfect": never only a picture, never the silver or gold star. */
export function PerfectMark({ animate = false }: { animate?: boolean }) {
  const { t } = useTranslation();
  return (
    <span class={`explore-perfect${animate ? ' explore-perfect--spin' : ''}`}>
      <svg class="explore-perfect__gem" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M6 0.5 11.5 6 6 11.5 0.5 6z" fill="currentColor" /></svg>
      <span class="explore-perfect__word">{t('explore.section.perfect')}</span>
    </span>
  );
}

const GLYPH: Record<Explore.StepItem['state'], string> = {
  done: '\u2713', inProgress: '\u25D0', open: '\u25CB', held: '\u25CC', afterOthers: '\u25CC', skipped: '\u2013',
};

/** The mark in front of a step: a shape and a hidden word, so the state never rests on color. */
export function StepStateMark({ state }: { state: Explore.StepItem['state'] }) {
  const { t } = useTranslation();
  return (
    <span class={`explore-stepmark explore-stepmark--${state}`}>
      <span aria-hidden="true">{GLYPH[state]}</span>
      <span class="kth-visually-hidden">{t(`explore.section.stepMark.${state}`)}</span>
    </span>
  );
}

/** Whether the page may move things around (reduced motion off). */
export function motionOk(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
