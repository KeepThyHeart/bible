import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { Crumbs } from './Crumbs';
import { ReviewPlayer } from './ReviewPlayer';
import { versesOfFn } from './useQuestionDetail';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { useController } from './useController';
import { useQuestionLabelsR2 } from './questionLabelsR2';

export interface DueReviewsPageProps { ctl: Explore.ExploreController; nav: ExploreNav }

type Phase =
  | { kind: 'intro' }
  | { kind: 'opening' }
  | { kind: 'between'; run: Explore.ReviewRun }
  | { kind: 'play'; run: Explore.ReviewRun }
  | { kind: 'saving' }
  | { kind: 'saveFailed'; run: Explore.ReviewRun }
  | { kind: 'error' }
  | { kind: 'end'; count: number };

/** Every review that is ready, taken as one sitting: one after the other with a quiet separator. */
export function DueReviewsPage({ ctl, nav }: DueReviewsPageProps) {
  const { t } = useTranslation();
  useController(ctl);
  const labels = useQuestionLabelsR2();
  // The sitting is fixed when the page opens: reviews finished meanwhile do not change its length.
  const sitting = useRef<Explore.ReviewSitting | null>(null);
  if (sitting.current === null) sitting.current = ctl.openDueReviews();
  const s = sitting.current;
  const [phase, setPhase] = useState<Phase>({ kind: 'intro' });
  const [finished, setFinished] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (phase.kind === 'end' || phase.kind === 'between') heading.current?.focus({ preventScroll: true }); }, [phase.kind]);

  const crumbs = [{ label: t('explore.crumbs.home'), route: routeTo.home() }, { label: t('explore.review.dueTitle') }];
  const home = <button type="button" class="kth-btn explore-btn" onClick={() => nav.go(routeTo.home())}>{t('explore.review.toHome')}</button>;

  const openNext = (done: number) => {
    setPhase({ kind: 'opening' });
    s.next().then(
      (run) => {
        if (!run) { setPhase({ kind: 'end', count: done }); return; }
        setPhase(done === 0 ? { kind: 'play', run } : { kind: 'between', run });
      },
      () => setPhase({ kind: 'error' }),
    );
  };
  const finish = (run: Explore.ReviewRun, done: number) => {
    setPhase({ kind: 'saving' });
    run.finish().then(
      () => { setFinished(done + 1); openNext(done + 1); },
      () => setPhase({ kind: 'saveFailed', run }),
    );
  };

  const nameOf = (run: Explore.ReviewRun): string => {
    const b = ctl.badge(run.badge);
    const sec = b?.def.sections.find((x) => x.key === run.section);
    return b && sec ? `${Explore.sectionTitle(b, sec, getLocalizedBookName)} · ${Explore.badgeTitle(b, getLocalizedBookName)}` : run.section;
  };

  let body;
  if (s.total === 0 && phase.kind === 'intro') {
    body = (
      <div class="explore-section__card">
        <p role="status">{t('explore.review.noneDue')}</p>
        <div class="explore-section__row">{home}</div>
      </div>
    );
  } else if (phase.kind === 'intro') {
    body = (
      <div class="explore-section__card">
        <p role="status">{t('explore.review.sitting', { count: s.total, minutes: s.minutes })}</p>
        <div class="explore-section__row">
          <button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={() => openNext(0)}>{t('explore.review.start')}</button>
          {home}
        </div>
      </div>
    );
  } else if (phase.kind === 'opening' || phase.kind === 'saving') body = <p role="status" class="explore-section__note">{t('explore.section.loading')}</p>;
  else if (phase.kind === 'error') body = <div class="explore-section__card"><p role="alert">{t('explore.review.openFailed')}</p><div class="explore-section__row">{home}</div></div>;
  else if (phase.kind === 'saveFailed') {
    const run = phase.run;
    body = (
      <div class="explore-section__card">
        <p role="alert">{t('explore.review.finishFailed')}</p>
        <div class="explore-section__row"><button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={() => finish(run, finished)}>{t('explore.section.retry')}</button></div>
      </div>
    );
  } else if (phase.kind === 'between') {
    const run = phase.run;
    body = (
      <div class="explore-section__card explore-review__between">
        <h2 class="explore-section__done-title" tabIndex={-1} ref={heading}>{t('explore.review.nextOne', { n: s.index + 1, total: s.total })}</h2>
        <p>{nameOf(run)}</p>
        <div class="explore-section__row">
          <button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={() => setPhase({ kind: 'play', run })}>{t('explore.review.continue')}</button>
          {home}
        </div>
      </div>
    );
  } else if (phase.kind === 'end') {
    body = (
      <div class="explore-section__card">
        <h2 class="explore-section__done-title" tabIndex={-1} ref={heading}>{t('explore.review.sittingDone')}</h2>
        <p>{t('explore.review.sittingCount', { count: phase.count })}</p>
        <div class="explore-section__row">{home}</div>
      </div>
    );
  } else {
    const run = phase.run;
    body = (
      <>
        <p class="explore-section__label" role="status">{t('explore.review.sittingAt', { n: s.index + 1, total: s.total })} · {nameOf(run)}</p>
        <ReviewPlayer key={`${s.index}`} run={run} labels={labels} versesOf={versesOfFn(ctl)} progress={() => run.counter()} onFinished={() => finish(run, finished)} />
      </>
    );
  }
  return (
    <div class="explore-section">
      <Crumbs items={crumbs} nav={nav} />
      {body}
    </div>
  );
}
