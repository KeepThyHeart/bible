/**
 * "Reschedule" for a fixed plan that has fallen behind, as a bottom sheet: the same three choices and words as the
 * desktop dialog (catch up gradually, move the dates, stop tracking dates). "Move the dates" shows the real dates
 * first. The caller owns what the choices do.
 */
import { useEffect, useState } from 'preact/hooks';
import { ReadingPlans } from '@bible/core/browser';
import { BottomSheet } from '@bible/ui';
import type { RpT } from './rpT';
import type { PlanLabels } from './labels';

export type ReschedulePreview = Awaited<ReturnType<ReadingPlans.ReadingPlanService['reschedulePreview']>>;

export interface RescheduleSheetProps {
  open: boolean;
  onClose: () => void;
  t: RpT;
  labels: PlanLabels;
  displayName: string;
  enrollment: ReadingPlans.Enrollment;
  today: ReadingPlans.TodayView;
  onStartCatchUp: () => void;
  onStopCatchUp: () => void;
  loadPreview: () => Promise<ReschedulePreview>;
  onMoveDates: () => void;
  onSwitchToFlexible: () => void;
}

const MAX_EXTRA = 2;

export function RescheduleSheet(p: RescheduleSheetProps) {
  const { t, labels, today, enrollment } = p;
  const [preview, setPreview] = useState<ReschedulePreview | null>(null);
  const [confirmFlexible, setConfirmFlexible] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!p.open) { setPreview(null); setConfirmFlexible(false); } }, [p.open]);

  const n = today.behindBy;
  const suggestion = today.pastEnd ? null : ReadingPlans.catchUpSuggestion(n);
  const extra = suggestion ? Math.min(MAX_EXTRA, suggestion.extraPerDay) : 0;
  const days = suggestion ? Math.ceil(n / Math.max(1, extra)) : 0;
  const catchingUp = enrollment.catchUp?.extraPerDay ?? 0;

  const openPreview = async () => {
    setBusy(true);
    try { setPreview(await p.loadPreview()); } catch { /* the screen shows service errors on its own actions */ } finally { setBusy(false); }
  };
  const choice = (title: string, hint: string, onClick: () => void, testId: string, disabled = false) => (
    <li class="rp-choice">
      <button type="button" class="kth-btn" onClick={onClick} disabled={disabled} data-testid={testId}>{title}</button>
      <span class="rp-choice__hint">{hint}</span>
    </li>
  );

  let title = t('readingPlans.reschedule.title', { name: p.displayName });
  let body;
  if (confirmFlexible) {
    title = t('readingPlans.settings.switchTitle');
    body = (
      <div class="rp-sheet__body">
        <p>{labels.todayCard.switchConfirmText}</p>
        <div class="rp-actions">
          <button type="button" class="kth-btn kth-btn--primary" onClick={() => { p.onSwitchToFlexible(); p.onClose(); }}>{labels.todayCard.switchToFlexible}</button>
          <button type="button" class="kth-btn" onClick={() => setConfirmFlexible(false)}>{labels.todayCard.cancel}</button>
        </div>
      </div>
    );
  } else if (preview) {
    title = t('readingPlans.behind.moveConfirmTitle');
    body = (
      <div class="rp-sheet__body">
        <p data-testid="move-preview">
          {t('readingPlans.behind.moveConfirmText', {
            n: preview.remainingDays,
            restart: labels.formatDate(preview.restartDate),
            oldStart: labels.formatDate(enrollment.startDate),
            newStart: labels.formatDate(preview.newStartDate),
            oldEnd: labels.formatDate(preview.oldEnd),
            newEnd: labels.formatDate(preview.newEnd),
          })}
        </p>
        <div class="rp-actions">
          <button type="button" class="kth-btn kth-btn--primary" data-testid="confirm-move" onClick={() => { p.onMoveDates(); p.onClose(); }}>{t('readingPlans.behind.move')}</button>
          <button type="button" class="kth-btn" onClick={() => setPreview(null)}>{t('readingPlans.nav.back')}</button>
        </div>
      </div>
    );
  } else {
    body = (
      <div class="rp-sheet__body">
        <p>{t('readingPlans.home.behindTitle', { n })}</p>
        <ul class="rp-choices" aria-label={t('readingPlans.behind.choices')}>
          {suggestion ? (
            catchingUp > 0 ? (
              <li class="rp-choice" data-testid="catch-up-on">
                <span>{t('readingPlans.behind.gradualOn', { n: catchingUp })}</span>
                <button type="button" class="kth-btn kth-btn--sm" onClick={() => { p.onStopCatchUp(); p.onClose(); }}>{t('readingPlans.behind.stop')}</button>
              </li>
            ) : choice(t('readingPlans.behind.gradual'), t('readingPlans.behind.gradualHint', { extra, days }),
              () => { p.onStartCatchUp(); p.onClose(); }, 'choice-gradual')
          ) : null}
          {choice(t('readingPlans.behind.move'), t('readingPlans.behind.moveHint'), () => { void openPreview(); }, 'choice-move', busy)}
          {choice(t('readingPlans.behind.stopDates'), t('readingPlans.behind.stopDatesHint'), () => setConfirmFlexible(true), 'choice-flexible')}
        </ul>
        <div class="rp-actions">
          <button type="button" class="kth-btn" onClick={p.onClose}>{labels.todayCard.cancel}</button>
        </div>
      </div>
    );
  }
  return (
    <BottomSheet open={p.open} onClose={p.onClose} title={title} labels={{ close: labels.todayCard.cancel }} maxHeight="80dvh" className="rp-sheet">
      {body}
    </BottomSheet>
  );
}
