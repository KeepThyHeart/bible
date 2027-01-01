/** A plan not followed yet: what it is, and where to begin. Nothing is saved until the reader begins. */
import { planStore, todayIso } from '../planStore';
import { startPlan } from '../savedPlan';
import type { PlanContent } from '../savedPlan';
import { goTo } from '../planRoute';
import { usePlanText } from '../usePlanText';
import { DayPicker } from './DayPicker';

export function PlanIntro({ planKey, version, content }: { planKey: string; version: number; content: PlanContent }) {
  const text = usePlanText();
  const { t } = text;
  const begin = (day: number): void => {
    planStore.put(startPlan({ key: planKey, version }, day, todayIso()));
    goTo(planKey, 'replace');
  };
  return (
    <>
      <p class="rp-note">{text.description(planKey)}</p>
      <div class="rp-row">
        <button type="button" class="kth-btn kth-btn--primary rp-big" onClick={() => begin(1)} data-testid="rp-begin">{t('beginDay1')}</button>
      </div>
      <h2 class="rp-heading">{t('orPickDay')}</h2>
      <DayPicker content={content} current={1} onPick={begin} />
    </>
  );
}
