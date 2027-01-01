/** Behind: hear the missed days in order, mark them, or let the dates give way. */
import { Dialog } from '@bible/ui';
import { canListen, listenToDay } from '../listening';
import { planStore, todayIso } from '../planStore';
import { firstUndone, markDays, missedDays, moveDatesToNext } from '../savedPlan';
import type { PlanContent, SavedPlan } from '../savedPlan';
import { usePlanText } from '../usePlanText';

export function CatchUp({ plan, content, onClose }: { plan: SavedPlan; content: PlanContent; onClose(): void }) {
  const { t } = usePlanText();
  const today = todayIso();
  const missed = missedDays(plan, content, today).filter((d) => content.day(d));
  const first = missed[0];
  if (first === undefined) return null;
  const apply = (fn: (p: SavedPlan) => SavedPlan): void => { planStore.update(plan.key, fn); onClose(); };
  return (
    <Dialog open onClose={onClose} title={t('behind', { n: missed.length })} labels={{ close: t('close') }} className="rp-sheet" size="sm">
      <div class="rp-choices">
        {canListen() && (
          <button type="button" class="kth-btn kth-btn--primary rp-choice" onClick={() => void listenToDay(plan.key, first, firstUndone(plan, content, first))}>
            <span>{t('playMissed', { day: first })}</span><span class="rp-choice__hint">{t('playMissedHint')}</span>
          </button>
        )}
        <button type="button" class="kth-btn rp-choice" onClick={() => apply((p) => moveDatesToNext(p, content, today))}>
          <span>{t('moveDates', { day: first })}</span><span class="rp-choice__hint">{t('moveDatesHint')}</span>
        </button>
        <button type="button" class="kth-btn rp-choice" onClick={() => apply((p) => markDays(p, content, missed, today))}>
          <span>{t('markMissed', { n: missed.length })}</span><span class="rp-choice__hint">{t('markMissedHint')}</span>
        </button>
      </div>
    </Dialog>
  );
}
