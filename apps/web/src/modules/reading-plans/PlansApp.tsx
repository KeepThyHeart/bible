/**
 * The Reading Plans page (`#/@plans`, lazy chunk): browse the plans, follow one from any day, and go on where
 * listening stopped. Made for a phone held in one hand; on a wide window the same column sits at the start edge.
 */
import './plans.scss';
import { useEffect, useRef, useState } from 'preact/hooks';
import { MessageBox } from '@bible/ui';
import { ReadingPlans } from '@bible/core/browser';
import { getOfflineBible } from '../../boot/offlineBible';
import { getShellContext, prefetchApp } from '../../host/appHost';
import { useStore } from '../../hooks/useStore';
import { CatchUp } from './components/CatchUp';
import { DayPicker } from './components/DayPicker';
import { PlanIntro } from './components/PlanIntro';
import { PlanList } from './components/PlanList';
import { PlanToday } from './components/PlanToday';
import { planStore, todayIso } from './planStore';
import { goTo, isLinkRoute, useRoute } from './planRoute';
import { contentOf, customKey, goToDay, nextDay, openLink } from './savedPlan';
import type { LinkOutcome } from './savedPlan';
import { usePlanText } from './usePlanText';

type Choice = Extract<LinkOutcome, { kind: 'choose' }>;

export function PlansApp() {
  const text = usePlanText();
  const { t } = text;
  const route = useRoute();
  useStore(planStore, () => planStore.current);
  const [problem, setProblem] = useState<'bad' | 'unknown' | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The reader (and its player) is fetched while the page is being read, so Listen has less to wait for.
  useEffect(() => {
    const timer = setTimeout(() => {
      prefetchApp('study');
      try { void getOfflineBible(getShellContext()).catch(() => {}); } catch { /* not booted (tests) */ }
    }, 300);
    return () => clearTimeout(timer);
  }, []);

  // A scanned or pasted link: applied once, then replaced in the URL so that a reload cannot apply it again.
  useEffect(() => {
    if (!isLinkRoute(route)) return;
    const link = ReadingPlans.parsePlanRoute(route);
    if (!link) { setProblem('bad'); goTo('all', 'replace'); return; }
    const key = link.kind === 'stock' ? link.id : customKey(link.id);
    const out = openLink(link, planStore.get(key), todayIso());
    if (out.kind === 'unknown') { setProblem('unknown'); goTo('all', 'replace'); return; }
    setProblem(null);
    if (out.kind === 'saved') planStore.put(out.plan); else { planStore.put(out.kept); setChoice(out); }
    goTo(key, 'replace');
  }, [route]);

  const [first, page] = route.split('/');
  const key = isLinkRoute(route) || first === 'all' ? null : first || planStore.current?.key || null;
  const saved = key ? planStore.get(key) : undefined;
  const stock = key && !saved ? ReadingPlans.getStockPlan(ReadingPlans.stockPlanKey(key)) : null;
  const plan = saved ?? (stock && key ? { key, version: stock.version, custom: undefined } : null);
  const content = plan && contentOf(plan);
  const name = plan ? text.planName(plan) : '';

  // A new page starts at its top, with its heading focused for a screen reader (not on the first page shown).
  const where = `${key ?? ''}/${page === 'days' ? 'days' : ''}`;
  const lastWhere = useRef(where);
  useEffect(() => {
    if (lastWhere.current === where) return;
    lastWhere.current = where;
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.closest('.rp-app')?.querySelector('.rp-scroll')?.scrollTo?.({ top: 0 });
  }, [where]);

  const heading = plan ? (page === 'days' ? t('changeDay') : name) : t('title');
  return (
    <section class="rp-app" aria-label={t('title')}>
      <div class="rp-scroll">
        <nav class="kth-crumbs" aria-label={t('crumbs')}>
          <ol class="kth-crumbs__list">
            {plan && <li class="kth-crumbs__item"><button type="button" class="kth-crumbs__link rp-tap" onClick={() => goTo('all')}>{t('title')}</button></li>}
            {plan && page === 'days' && (
              <li class="kth-crumbs__item"><span class="kth-crumbs__sep" aria-hidden="true">›</span><button type="button" class="kth-crumbs__link rp-tap" onClick={() => goTo(plan.key)}>{name}</button></li>
            )}
            <li class="kth-crumbs__item">
              {plan && <span class="kth-crumbs__sep" aria-hidden="true">›</span>}
              <h1 class="kth-crumbs__current" tabIndex={-1} ref={headingRef}>{heading}</h1>
            </li>
          </ol>
        </nav>
        {problem && <p class="rp-problem" role="alert">{t(problem === 'bad' ? 'linkBad' : 'linkUnknown')}</p>}
        {!plan && !isLinkRoute(route) && <PlanList />}
        {plan && !content && (
          <div class="rp-row">
            <p class="rp-problem" role="alert">{t('changed')}</p>
            <button type="button" class="kth-btn rp-tap" onClick={() => setRemoving(plan.key)}>{t('remove')}</button>
          </div>
        )}
        {plan && content && !saved && <PlanIntro key={plan.key} planKey={plan.key} version={plan.version} content={content} />}
        {saved && content && page === 'days' && (
          <>
            <p class="rp-note">{t('changeDayHint')}</p>
            <DayPicker content={content} plan={saved} current={nextDay(saved, content) ?? content.dayCount}
              onPick={(day) => { planStore.update(saved.key, (p) => goToDay(p, day, todayIso())); goTo(saved.key); }} />
          </>
        )}
        {saved && content && page !== 'days' && <PlanToday key={`${saved.key}/${page ?? ''}`} plan={saved} content={content} onRemove={() => setRemoving(saved.key)} />}
      </div>
      {saved && content && page === 'catch-up' && <CatchUp plan={saved} content={content} onClose={() => goTo(saved.key, 'replace')} />}
      <MessageBox
        open={choice !== null}
        title={t('whichPlace')}
        message={choice ? t('whichPlaceText', { here: choice.here ?? 0, link: choice.link }) : ''}
        confirmLabel={t('useLink', { day: choice?.link ?? 0 })}
        cancelLabel={choice?.here ? t('keepHere', { day: choice.here }) : t('keepFinished')}
        onConfirm={() => { if (choice) planStore.put(choice.moved); setChoice(null); }}
        onCancel={() => setChoice(null)}
      />
      <MessageBox
        open={removing !== null}
        tone="danger"
        title={t('removeTitle')}
        message={t('removeText')}
        confirmLabel={t('removeConfirm')}
        cancelLabel={t('cancel')}
        onConfirm={() => { if (removing) planStore.remove(removing); setRemoving(null); goTo('all', 'replace'); }}
        onCancel={() => setRemoving(null)}
      />
    </section>
  );
}
