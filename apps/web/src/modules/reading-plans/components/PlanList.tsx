/** Every plan to choose from, with the ones followed here first. */
import { useMemo } from 'preact/hooks';
import { ReadingPlans } from '@bible/core/browser';
import { ReadingPlanLibrary } from '@bible/ui';
import { useStore } from '../../../hooks/useStore';
import { planStore } from '../planStore';
import { contentOf, nextDay } from '../savedPlan';
import { goTo } from '../planRoute';
import { usePlanText } from '../usePlanText';

export function PlanList() {
  const text = usePlanText();
  const { t } = text;
  useStore(planStore, () => planStore.list().length);
  const mine = planStore.list();
  const followed = new Set(mine.map((p) => p.key));
  const others = useMemo(() => ReadingPlans.listStockPlans(), []).filter((p) => !followed.has(p.key.slice(ReadingPlans.STOCK_PREFIX.length)));
  const idOf = (key: string): string => key.slice(ReadingPlans.STOCK_PREFIX.length);
  return (
    <>
      {mine.length > 0 && (
        <section aria-labelledby="rp-mine">
          <h2 id="rp-mine" class="rp-heading">{t('yours')}</h2>
          <ul class="rp-cards">
            {mine.map((p) => {
              const content = contentOf(p);
              const next = content && nextDay(p, content);
              return (
                <li key={p.key}>
                  <button type="button" class="rp-card" onClick={() => goTo(p.key)} data-testid="rp-mine">
                    <span class="rp-card__name">{text.planName(p)}</span>
                    <span class="rp-card__meta">
                      {!content ? t('changed') : next ? t('dayOf', { day: next, count: content.dayCount }) : t('finished')}
                    </span>
                    <i class="fa-solid fa-chevron-right rtl-mirror rp-card__go" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section aria-labelledby="rp-all">
        <h2 id="rp-all" class="rp-heading">{mine.length ? t('more') : t('choose')}</h2>
        <ReadingPlanLibrary
          plans={others}
          nameOf={(p) => text.planName({ key: idOf(p.key) })}
          descriptionOf={(p) => text.description(idOf(p.key))}
          onStart={(key) => goTo(idOf(key))}
          labels={{
            list: t('title'), start: t('view'), startNamed: (name) => t('viewNamed', { name }),
            summary: (days, minutes) => t('summary', { days, minutes }), tracks: (n) => t('tracks', { n }),
          }}
        />
      </section>
    </>
  );
}
