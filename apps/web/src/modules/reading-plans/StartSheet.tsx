/** Starting a stock plan: flexible or fixed pacing, then Start. (Reading days and start date keep their defaults.) */
import { useState } from 'preact/hooks';
import { ReadingPlans } from '@bible/core/browser';
import { BottomSheet } from '@bible/ui';
import type { RpT } from './rpT';
import type { PlanLabels } from './labels';

export interface StartSheetProps {
  plan: ReadingPlans.PlanSummary | null;
  t: RpT;
  labels: PlanLabels;
  onClose: () => void;
  onStart: (planKey: string, pacing: ReadingPlans.Pacing) => void;
}

export function StartSheet({ plan, t, labels, onClose, onStart }: StartSheetProps) {
  const [pacing, setPacing] = useState<ReadingPlans.Pacing>('flexible');
  const name = plan ? labels.stockName(plan) : '';
  return (
    <BottomSheet open={plan !== null} onClose={onClose} title={name} labels={{ close: labels.todayCard.cancel }} maxHeight="80dvh" className="rp-sheet">
      <div class="rp-sheet__body">
        <fieldset class="rp-pacing">
          <legend>{t('readingPlans.builder.schedule')}</legend>
          <label class="rp-pacing__opt">
            <input type="radio" name="rp-pacing" checked={pacing === 'flexible'} onChange={() => setPacing('flexible')} />
            <span><strong>{t('readingPlans.builder.flexible')}</strong><br />{t('readingPlans.builder.flexibleHint')}</span>
          </label>
          <label class="rp-pacing__opt">
            <input type="radio" name="rp-pacing" checked={pacing === 'fixed'} onChange={() => setPacing('fixed')} />
            <span><strong>{t('readingPlans.builder.fixed')}</strong><br />{t('readingPlans.builder.fixedHint')}</span>
          </label>
        </fieldset>
        <div class="rp-actions">
          <button type="button" class="kth-btn kth-btn--primary" data-testid="rp-start" onClick={() => plan && onStart(plan.key, pacing)}>
            {t('readingPlans.settings.startButton', { name })}
          </button>
          <button type="button" class="kth-btn" onClick={onClose}>{labels.todayCard.cancel}</button>
        </div>
      </div>
    </BottomSheet>
  );
}
