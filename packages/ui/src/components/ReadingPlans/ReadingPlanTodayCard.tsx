/**
 * ReadingPlanTodayCard: one active plan's "today" (task 0073). Header, a checkbox per reading with a time
 * estimate and an Open button, a "mark day read" toggle and, for fixed pacing, a behind banner with a catch-up
 * hint, reschedule and a confirmed switch to flexible. Stateless apart from the inline confirmation.
 */
import { useState } from 'react';
import { ReadingPlans } from '@bible/core/browser';

export interface ReadingPlanTodayCardLabels {
  /** "Day 3 of 365". */
  dayOf: (day: number, count: number) => string;
  percent: (p: number) => string;
  minutes: (n: number) => string;
  open: string;
  markDayRead: string;
  markDayUnread: string;
  /** Confirmation shown when the day is marked read with no reading ticked. */
  markDayConfirmText: string;
  completed: string;
  notStarted: string;
  restDay: string;
  behind: (n: number) => string;
  catchUp: (extraPerDay: number, days: number) => string;
  missed: (days: number[]) => string;
  /** "and 5 more": shown when the missed-days list is truncated. */
  missedMore: (n: number) => string;
  reschedule: string;
  switchToFlexible: string;
  switchConfirmText: string;
  confirm: string;
  cancel: string;
  /** Accessible name of the Open button for one reading. */
  openReading: (reading: string) => string;
  /** Accessible name of the readings list. */
  readings: string;
  /** "Listen to today's reading" (shown when `onListen` is given). */
  listen: string;
  /** "Listen on your phone" (shown when `onListenOnPhone` is given). */
  listenOnPhone: string;
}

export const DEFAULT_READING_PLAN_TODAY_CARD_LABELS: ReadingPlanTodayCardLabels = {
  dayOf: (d, n) => `Day ${d} of ${n}`,
  percent: (p) => `${p}%`,
  minutes: (n) => `~${n} min`,
  open: 'Open',
  markDayRead: 'Mark day read',
  markDayUnread: 'Mark day unread',
  markDayConfirmText: 'None of today\'s readings are ticked. Mark the whole day read anyway?',
  completed: 'This plan is finished. Well done!',
  notStarted: 'This plan has not started yet.',
  restDay: 'Rest day',
  behind: (n) => (n === 1 ? 'You are 1 day behind' : `You are ${n} days behind`),
  catchUp: (e, d) => `To catch up, read ${e} extra ${e === 1 ? "day's" : "days'"} readings on each of the next ${d} ${d === 1 ? 'day' : 'days'}`,
  missed: (days) => `Missed: day ${days.join(', ')}`,
  missedMore: (n) => `and ${n} more`,
  reschedule: 'Reschedule from today',
  switchToFlexible: 'Switch to flexible',
  switchConfirmText:
    'A flexible plan does not keep track of missed days, so it may take longer than scheduled. Switch?',
  confirm: 'Confirm',
  cancel: 'Cancel',
  openReading: (r) => `Open ${r}`,
  readings: 'Readings',
  listen: "Listen to today's reading",
  listenOnPhone: 'Listen on your phone',
};

const MAX_MISSED_SHOWN = 10;

export interface ReadingPlanTodayCardProps {
  view: ReadingPlans.TodayView;
  formatReading: (r: ReadingPlans.Reading) => string;
  trackName?: (trackId: string) => string;
  percent?: number;
  catchUp?: { extraPerDay: number; days: number } | null;
  onToggleReading: (index: number, done: boolean) => void;
  onToggleDay: (done: boolean) => void;
  onOpenReading: (reading: ReadingPlans.Reading) => void;
  onOpenPlan?: () => void;
  onShift?: () => void;
  onSwitchToFlexible?: () => void;
  /** Listen to today's unread readings; the button shows only while one is unread. */
  onListen?: () => void;
  /** Open the "listen on your phone" code for today's reading. */
  onListenOnPhone?: () => void;
  labels?: Partial<ReadingPlanTodayCardLabels>;
  dir?: 'ltr' | 'rtl';
}

export function ReadingPlanTodayCard({
  view, formatReading, trackName, percent, catchUp, onToggleReading, onToggleDay, onOpenReading, onOpenPlan, onShift,
  onSwitchToFlexible, onListen, onListenOnPhone, labels, dir,
}: ReadingPlanTodayCardProps) {
  const L = { ...DEFAULT_READING_PLAN_TODAY_CARD_LABELS, ...labels };
  const [confirming, setConfirming] = useState(false);
  const [confirmingDay, setConfirmingDay] = useState(false);
  const showBehind = view.behindBy > 0 && !view.completed && !view.notStarted;
  const restOnly = view.day === null && view.restDay && !view.completed && !view.notStarted;

  return (
    <section className="kth-rp-card" aria-label={view.planName} dir={dir}>
      <header className="kth-rp-card__header">
        {onOpenPlan ? (
          <button type="button" className="kth-btn kth-btn--ghost kth-rp-card__title" onClick={onOpenPlan}>{view.planName}</button>
        ) : (
          <h3 className="kth-rp-card__title">{view.planName}</h3>
        )}
        {view.day !== null ? <span className="kth-rp-card__day">{L.dayOf(view.day, view.dayCount)}</span> : null}
        {percent !== undefined ? <span className="kth-rp-card__percent">{L.percent(percent)}</span> : null}
      </header>

      {view.completed ? <p className="kth-rp-card__message">{L.completed}</p> : null}
      {view.notStarted ? <p className="kth-rp-card__message">{L.notStarted}</p> : null}
      {restOnly ? <p className="kth-rp-card__message">{L.restDay}</p> : null}

      {showBehind ? (
        <div className="kth-rp-behind">
          <p className="kth-rp-behind__text" role="status">{L.behind(view.behindBy)}</p>
          {catchUp ? <p className="kth-rp-behind__hint">{L.catchUp(catchUp.extraPerDay, catchUp.days)}</p> : null}
          {view.missedDays.length > 0 ? <p className="kth-rp-behind__missed">{L.missed(view.missedDays.slice(0, MAX_MISSED_SHOWN))}{view.missedDays.length > MAX_MISSED_SHOWN ? ` ${L.missedMore(view.missedDays.length - MAX_MISSED_SHOWN)}` : ''}</p> : null}
          {confirming ? (
            <div className="kth-rp-behind__confirm" role="group" aria-label={L.switchToFlexible}>
              <p className="kth-rp-behind__hint">{L.switchConfirmText}</p>
              <div className="kth-rp-behind__actions">
                <button type="button" className="kth-btn kth-btn--sm kth-btn--primary"
                  onClick={() => { setConfirming(false); onSwitchToFlexible?.(); }}>{L.confirm}</button>
                <button type="button" className="kth-btn kth-btn--sm" onClick={() => setConfirming(false)}>{L.cancel}</button>
              </div>
            </div>
          ) : (
            <div className="kth-rp-behind__actions">
              {onShift ? <button type="button" className="kth-btn kth-btn--sm" onClick={onShift}>{L.reschedule}</button> : null}
              {onSwitchToFlexible ? (
                <button type="button" className="kth-btn kth-btn--sm" onClick={() => setConfirming(true)}>{L.switchToFlexible}</button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {view.day !== null && view.readings.length > 0 ? (
        <>
          <ul className="kth-rp-readings" aria-label={L.readings}>
            {view.readings.map((r) => {
              const ref = formatReading(r.reading);
              const prefix = r.reading.track && trackName ? `${trackName(r.reading.track)}: ` : '';
              return (
                <li key={r.index} className="kth-rp-reading">
                  <label className="kth-rp-reading__label">
                    <input type="checkbox" checked={r.done} onChange={(e) => onToggleReading(r.index, e.currentTarget.checked)} />
                    <span className={r.done ? 'kth-rp-reading__text kth-rp-reading__text--done' : 'kth-rp-reading__text'}>
                      {prefix}{ref}
                    </span>
                  </label>
                  <span className="kth-rp-reading__minutes">{L.minutes(ReadingPlans.estimateMinutes(r.verses))}</span>
                  <button type="button" className="kth-btn kth-btn--sm" aria-label={L.openReading(prefix + ref)}
                    onClick={() => onOpenReading(r.reading)}>{L.open}</button>
                </li>
              );
            })}
          </ul>
          <div className="kth-rp-card__footer">
            {(onListen || onListenOnPhone) && !view.dayDone && view.readings.some((r) => !r.done) ? (
              <div className="kth-rp-card__listen">
                {onListen ? <button type="button" className="kth-btn kth-btn--sm kth-btn--primary" onClick={onListen}>{L.listen}</button> : null}
                {onListenOnPhone ? <button type="button" className="kth-btn kth-btn--sm" onClick={onListenOnPhone}>{L.listenOnPhone}</button> : null}
              </div>
            ) : null}
            {confirmingDay ? (
              <div role="group" aria-label={L.markDayRead}>
                <p className="kth-rp-behind__hint">{L.markDayConfirmText}</p>
                <div className="kth-rp-behind__actions">
                  <button type="button" className="kth-btn kth-btn--sm kth-btn--primary"
                    onClick={() => { setConfirmingDay(false); onToggleDay(true); }}>{L.confirm}</button>
                  <button type="button" className="kth-btn kth-btn--sm" onClick={() => setConfirmingDay(false)}>{L.cancel}</button>
                </div>
              </div>
            ) : (
              <button type="button" className="kth-btn kth-btn--sm" onClick={() => {
                if (view.dayDone) { onToggleDay(false); return; }
                if (view.readings.some((r) => r.done)) { onToggleDay(true); return; }
                setConfirmingDay(true);
              }}>
                {view.dayDone ? L.markDayUnread : L.markDayRead}
              </button>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
