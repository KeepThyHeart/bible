/**
 * The compact queue status bar on the practice screen (design-r2 R2-3).
 *
 * Shown for every flow except a single verse. `today` and `anyway` flows know how much is left, so
 * they show "{done} of {total} done · {left} left" with a segmented track; the open-ended flows
 * (`mixed`, `activity`) only know what has been done, so they show "{n} done" and no track.
 *
 * `total = max(startTotal, done + left)`: skipping a verse or "Learn a new verse" changes the
 * remainder, and the bar must never claim fewer than were already counted.
 */

import { el } from './dom';
import { tr } from './i18n';

export interface QueueBarInput {
  /** Items finished (or skipped) so far in this flow. */
  done: number;
  /** Items still to go, or `null` when the flow cannot count them. */
  left: number | null;
  /** The total recorded when the flow started, if any. */
  startTotal?: number;
  /** A timed run: time left replaces verses left. */
  time?: { remainingMs: number; budgetMs: number };
}

/** Most segments drawn; a longer queue is shown as a plain proportional fill. */
const MAX_SEGMENTS = 30;

/** "4:07" for a time left, rounded up to the second. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function timeBar(done: number, time: { remainingMs: number; budgetMs: number }): HTMLElement {
  const text = tr('memory.ui.practice.timeLeft', '{time} left', { time: formatClock(time.remainingMs) });
  const used = time.budgetMs > 0 ? Math.min(100, ((time.budgetMs - time.remainingMs) / time.budgetMs) * 100) : 100;
  return el('div', { class: 'sm-queue-bar sm-queue-time' }, [
    el('span', { class: 'sm-queue-text', text }),
    el(
      'div',
      {
        class: 'sm-queue-track',
        attrs: {
          role: 'progressbar',
          'aria-label': tr('memory.ui.practice.timeProgress', 'Practice time'),
          'aria-valuemin': '0',
          'aria-valuemax': String(Math.round(time.budgetMs / 1000)),
          'aria-valuenow': String(Math.round((time.budgetMs - time.remainingMs) / 1000)),
          'aria-valuetext': text,
        },
      },
      [el('span', { class: 'sm-queue-fill', style: { width: `${used}%` } })],
    ),
    el('span', { class: 'sm-queue-text sm-queue-done', text: tr('memory.ui.practice.queueDoneOnly', '{count} done', { count: done }) }),
  ]);
}

export function queueBar(input: QueueBarInput): HTMLElement {
  const done = Math.max(0, input.done);
  if (input.time) return timeBar(done, input.time);

  if (input.left === null) {
    return el('div', { class: 'sm-queue-bar' }, [
      el('span', {
        class: 'sm-queue-text',
        text: tr('memory.ui.practice.queueDoneOnly', '{count} done', { count: done }),
      }),
    ]);
  }

  const left = Math.max(0, input.left);
  const total = Math.max(input.startTotal ?? 0, done + left);
  const text = tr('memory.ui.practice.queueCount', '{done} of {total} done · {left} left', { done, total, left });

  const children: (HTMLElement | null)[] = [el('span', { class: 'sm-queue-text', text })];
  if (total > 0) {
    const track = el(
      'div',
      {
        class: 'sm-queue-track',
        attrs: {
          role: 'progressbar',
          'aria-label': tr('memory.ui.practice.queueProgress', 'Practice queue'),
          'aria-valuemin': '0',
          'aria-valuemax': String(total),
          'aria-valuenow': String(Math.min(done, total)),
          'aria-valuetext': text,
        },
      },
      total <= MAX_SEGMENTS
        ? Array.from({ length: total }, (_, i) =>
            el('span', { class: i < done ? 'sm-queue-seg sm-queue-seg-done' : 'sm-queue-seg' }),
          )
        : [
            el('span', {
              class: 'sm-queue-fill',
              style: { width: `${Math.min(100, (done / total) * 100)}%` },
            }),
          ],
    );
    children.push(track);
  }
  return el('div', { class: 'sm-queue-bar' }, children);
}
