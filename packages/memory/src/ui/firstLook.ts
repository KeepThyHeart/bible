/**
 * First look: the first time a verse comes up in any activity, show it whole so the user has seen it
 * complete at least once, then start the activity (task 0219, round 3). The core says when
 * (`SessionView.firstLook`, recorded as a synced Memory setting).
 */

import type { PassageContext } from '../core/types';
import { button, el } from './dom';
import { tr } from './i18n';
import './styles/practice.css';

export function renderFirstLook(context: PassageContext, onContinue: () => void): HTMLElement {
  const verses = context.verses.map((v) =>
    el('p', { class: 'sm-firstlook-verse' }, [
      el('sup', { class: 'sm-firstlook-label', text: v.label, attrs: { 'aria-hidden': 'true' } }),
      ` ${v.words.join(' ')}`,
    ]),
  );
  const go = button(tr('memory.ui.firstLook.start', 'Start practicing'), onContinue, { class: 'sm-btn sm-btn-primary' });
  const root = el('section', { class: 'sm-screen sm-firstlook' }, [
    el('h2', { class: 'sm-screen-title', text: context.reference, attrs: { tabindex: '-1' } }),
    el('p', { class: 'sm-hint', text: tr('memory.ui.firstLook.hint', 'Read this verse through first. Then you will practice it.') }),
    el('div', { class: 'sm-firstlook-text' }, verses),
    el('div', { class: 'sm-firstlook-actions' }, [go]),
  ]);
  queueMicrotask(() => go.focus());
  return root;
}
