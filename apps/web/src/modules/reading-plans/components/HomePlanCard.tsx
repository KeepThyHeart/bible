/** Home: go on with the plan followed here, in one tap. */
import { openApp } from '../../../host/appHost';
import { useStore } from '../../../hooks/useStore';
import { READING_PLANS_APP_ID } from '../manifest';
import { planStore } from '../planStore';
import { contentOf, nextDay } from '../savedPlan';
import { usePlanText } from '../usePlanText';

export function HomePlanCard() {
  const text = usePlanText();
  const plan = useStore(planStore, () => planStore.current);
  const content = plan && contentOf(plan);
  const day = plan && content ? nextDay(plan, content) : null;
  if (!plan || !content || day === null) return null;
  return (
    <button type="button" class="rp-card rp-home" onClick={() => { void openApp(READING_PLANS_APP_ID, plan.key); }} data-testid="rp-home">
      <i class="fa-solid fa-calendar-days rp-home__icon" aria-hidden="true" />
      <span class="rp-card__name">{text.t('continueHome', { day })}</span>
      <span class="rp-card__meta">{text.planName(plan)}{content.day(day) ? ` · ${text.day(content, day)}` : ''}</span>
    </button>
  );
}
