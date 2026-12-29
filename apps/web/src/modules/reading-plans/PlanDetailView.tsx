/** One plan: its numbers, the week strip, the day grid with the readings of the picked day, and pause/resume/remove. */
import { useState } from 'preact/hooks';
import { ReadingPlans } from '@bible/core/browser';
import { ReadingPlanDayGrid, ReadingPlanWeekStrip } from '@bible/ui';
import type { RpT } from './rpT';
import type { PlanLabels } from './labels';

export interface PlanDetailViewProps {
  detail: ReadingPlans.EnrollmentDetail;
  progress: ReadingPlans.ProgressIndex;
  t: RpT;
  labels: PlanLabels;
  onBack: () => void;
  onToggleReading: (day: number, index: number, done: boolean) => void;
  onOpenReading: (r: ReadingPlans.Reading) => void;
  onPause: () => void;
  onResume: () => void;
  onRemove: () => void;
}

export function PlanDetailView({ detail, progress, t, labels, onBack, onToggleReading, onOpenReading, onPause, onResume, onRemove }: PlanDetailViewProps) {
  const { enrollment, plan, stats, statuses, week, today } = detail;
  const [day, setDay] = useState<number>(today.day ?? today.upcomingDay ?? 1);
  const readings = plan.days[day - 1]?.readings ?? [];
  const name = labels.planName(enrollment.planKey, enrollment.planName);
  const paused = enrollment.status === 'paused';
  return (
    <section class="rp-detail" aria-label={name} data-testid="rp-detail">
      <button type="button" class="kth-btn kth-btn--ghost rp-back" onClick={onBack}>{t('readingPlans.nav.backToPlans')}</button>
      <h2 class="rp-detail__title">{name}</h2>
      <ul class="rp-stats" aria-label={t('readingPlans.detail.stats')}>
        <li>{t('readingPlans.detail.daysRead', { done: stats.daysDone, total: stats.dayCount })}</li>
        <li>{t('readingPlans.detail.percent', { percent: Math.floor(stats.percent) })}</li>
        {stats.scheduledFinish ? <li>{t('readingPlans.detail.scheduledFinish', { date: labels.formatDate(stats.scheduledFinish) })}</li> : null}
      </ul>
      <ReadingPlanWeekStrip days={week} weekdayNames={labels.weekdayNames} formatDate={labels.formatDate} labels={labels.weekStrip} />
      <ReadingPlanDayGrid statuses={statuses} selectedDay={day} onSelectDay={setDay} labels={labels.dayGrid} />
      <h3 class="rp-detail__day">{t('readingPlans.home.day', { day })}</h3>
      <ul class="kth-rp-readings" aria-label={labels.todayCard.readings}>
        {readings.map((r, i) => {
          const done = progress.get(day)?.has(i) ?? false;
          const text = (r.track ? `${labels.trackName(r.track)}: ` : '') + labels.formatReading(r);
          return (
            <li key={i} class="kth-rp-reading">
              <label class="kth-rp-reading__label">
                <input type="checkbox" checked={done} onChange={(e) => onToggleReading(day, i, e.currentTarget.checked)} aria-label={t('readingPlans.today.markReading', { reading: text })} />
                <span class={done ? 'kth-rp-reading__text kth-rp-reading__text--done' : 'kth-rp-reading__text'}>{text}</span>
              </label>
              <button type="button" class="kth-btn kth-btn--sm" aria-label={labels.todayCard.openReading(text)} onClick={() => onOpenReading(r)}>{labels.todayCard.open}</button>
            </li>
          );
        })}
      </ul>
      <div class="rp-actions" role="group" aria-label={t('readingPlans.detail.actions')}>
        {paused
          ? <button type="button" class="kth-btn" onClick={onResume}>{t('readingPlans.settings.resume')}</button>
          : <button type="button" class="kth-btn" onClick={onPause}>{t('readingPlans.settings.pause')}</button>}
        <button type="button" class="kth-btn kth-btn--danger" onClick={onRemove}>{t('readingPlans.settings.remove')}</button>
      </div>
    </section>
  );
}
