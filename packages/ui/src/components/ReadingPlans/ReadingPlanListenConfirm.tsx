/**
 * ReadingPlanListenConfirm: the question after listening to a plan day, "Mark today's reading as done?".
 * The readings heard to the end start selected, the others not; nothing is ticked until the user confirms.
 * Stateless apart from the selection; the app ticks what `onConfirm` returns.
 */
import { useState } from 'react';

export interface ReadingPlanListenConfirmLabels {
  title: string;
  intro: string;
  heard: string;
  notHeard: string;
  mark: string;
  notNow: string;
  /** Accessible name of the readings list. */
  readings: string;
  /** "Day 4" */
  day: (day: number) => string;
}

export const DEFAULT_READING_PLAN_LISTEN_CONFIRM_LABELS: ReadingPlanListenConfirmLabels = {
  title: "Mark today's reading as done?",
  intro: 'Choose the readings you finished. The ones you heard to the end are already selected.',
  heard: 'Heard to the end',
  notHeard: 'Not heard to the end',
  mark: 'Mark as done',
  notNow: 'Not now',
  readings: 'Readings',
  day: (d) => `Day ${d}`,
};

export interface ReadingPlanListenConfirmItem {
  /** Index of the reading within the plan day. */
  reading: number;
  label: string;
  heard: boolean;
}

export interface ReadingPlanListenConfirmProps {
  planName: string;
  day: number;
  items: readonly ReadingPlanListenConfirmItem[];
  /** The readings the user left selected (possibly none: then "Mark as done" is disabled). */
  onConfirm: (readings: number[]) => void;
  onNotNow: () => void;
  labels?: Partial<ReadingPlanListenConfirmLabels>;
  dir?: 'ltr' | 'rtl';
}

export function ReadingPlanListenConfirm({ planName, day, items, onConfirm, onNotNow, labels, dir }: ReadingPlanListenConfirmProps) {
  const L = { ...DEFAULT_READING_PLAN_LISTEN_CONFIRM_LABELS, ...labels };
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set(items.filter((i) => i.heard).map((i) => i.reading)));
  const toggle = (reading: number, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(reading); else next.delete(reading);
    setPicked(next);
  };
  return (
    <section className="kth-rp-listen-confirm" role="group" aria-labelledby="kth-rp-lc-title" dir={dir}>
      <h3 id="kth-rp-lc-title" className="kth-rp-listen-confirm__title">{L.title}</h3>
      <p className="kth-rp-listen-confirm__sub">{planName} · {L.day(day)}</p>
      <p className="kth-rp-listen-confirm__intro">{L.intro}</p>
      <ul className="kth-rp-readings" aria-label={L.readings}>
        {items.map((i) => (
          <li key={i.reading} className="kth-rp-reading">
            <label className="kth-rp-reading__label">
              <input type="checkbox" checked={picked.has(i.reading)} onChange={(e) => toggle(i.reading, e.currentTarget.checked)} />
              <span className="kth-rp-reading__text">{i.label}</span>
            </label>
            <span className="kth-rp-reading__minutes">{i.heard ? L.heard : L.notHeard}</span>
          </li>
        ))}
      </ul>
      <div className="kth-rp-behind__actions">
        <button type="button" className="kth-btn kth-btn--primary" disabled={picked.size === 0}
          onClick={() => onConfirm([...picked].sort((a, b) => a - b))}>{L.mark}</button>
        <button type="button" className="kth-btn" onClick={onNotNow}>{L.notNow}</button>
      </div>
    </section>
  );
}
