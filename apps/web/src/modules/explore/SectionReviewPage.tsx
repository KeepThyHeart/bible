import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { Crumbs } from './Crumbs';
import { ReviewPlayer } from './ReviewPlayer';
import { versesOfFn } from './useQuestionDetail';
import { dayRefOf } from './ReviewSupport';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { useController } from './useController';
import { useQuestionLabelsR2 } from './questionLabelsR2';
import { waitingCtx, waitingText } from './waitingText';

export interface SectionReviewPageProps { ctl: Explore.ExploreController; nav: ExploreNav; badgeKey: string; sectionKey: string }

type Phase =
  | { kind: 'loading' }
  | { kind: 'play'; run: Explore.ReviewRun }
  | { kind: 'notDue'; waiting: Explore.Waiting | null; allDone?: boolean }
  | { kind: 'error' }
  | { kind: 'saving'; run: Explore.ReviewRun }
  | { kind: 'saveFailed'; run: Explore.ReviewRun }
  | { kind: 'done'; right: number; asked: number; next: Explore.Waiting | 'allDone' | null };

/** The sentence about the next review of a section, from its section model. */
export async function nextReviewLine(ctl: Explore.ExploreController, badge: string, section: string): Promise<Explore.Waiting | 'allDone' | null> {
  const m = await ctl.sectionModel(badge, section);
  const r = m?.review;
  if (!r) return null;
  if (r.kind === 'next') return { kind: 'reviewNotDue', section, n: r.n, opens: r.opens };
  if (r.kind === 'ready') return { kind: 'reviewReady', section, n: r.n, minutes: r.minutes };
  if (r.kind === 'done') return 'allDone';
  return null;
}

export function SectionReviewPage(props: SectionReviewPageProps) {
  const { t } = useTranslation();
  useController(props.ctl);
  const b = props.ctl.badge(props.badgeKey);
  if (!b || !b.def.sections.some((s) => s.key === props.sectionKey)) {
    return (
      <div class="explore-page">
        <p>{t('explore.notFound.badge')}</p>
        <button type="button" class="kth-btn explore-btn" onClick={() => props.nav.go(routeTo.home())}>{t('explore.notFound.home')}</button>
      </div>
    );
  }
  return <SectionReviewBody key={`${props.badgeKey}/${props.sectionKey}`} {...props} />;
}

function SectionReviewBody({ ctl, nav, badgeKey, sectionKey }: SectionReviewPageProps) {
  const { t, i18n } = useTranslation();
  const labels = useQuestionLabelsR2();
  const badge = ctl.badge(badgeKey)!;
  const section = badge.def.sections.find((s) => s.key === sectionKey)!;
  const badgeName = Explore.badgeTitle(badge, getLocalizedBookName);
  const sectionName = Explore.sectionTitle(badge, section, getLocalizedBookName);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let live = true;
    ctl.openSectionReview(badgeKey, sectionKey).then(
      (run) => { if (live) setPhase({ kind: 'play', run }); },
      (e: unknown) => {
        if (!live) return;
        if (e instanceof Explore.ReviewNotDueError) {
          const day = e.dueDay;
          if (day !== undefined) { setPhase({ kind: 'notDue', waiting: { kind: 'reviewNotDue', section: sectionKey, n: 1, opens: dayRefOf(ctl, day) } }); return; }
          nextReviewLine(ctl, badgeKey, sectionKey).then(
            (w) => { if (live) setPhase({ kind: 'notDue', waiting: w && w !== 'allDone' ? w : null, allDone: w === 'allDone' }); },
            () => { if (live) setPhase({ kind: 'notDue', waiting: null }); },
          );
        } else setPhase({ kind: 'error' });
      },
    );
    return () => { live = false; };
  }, [ctl, badgeKey, sectionKey]);

  useEffect(() => { if (phase.kind === 'done') heading.current?.focus({ preventScroll: true }); }, [phase.kind]);

  const finish = (run: Explore.ReviewRun) => {
    setPhase({ kind: 'saving', run });
    run.finish().then(
      async (o) => {
        let next: Explore.Waiting | 'allDone' | null = null;
        try { next = await nextReviewLine(ctl, badgeKey, sectionKey); } catch { /* no line */ }
        // rtl-physical: "right" is a score count, not a CSS property
        setPhase({ kind: 'done', right: o.right, asked: o.asked, next });
      },
      () => setPhase({ kind: 'saveFailed', run }),
    );
  };

  const wctx = waitingCtx(ctl, badgeKey, i18n.language || 'en', getLocalizedBookName, Date.parse(ctl.nowIso()));
  const crumbs = [
    { label: t('explore.crumbs.home'), route: routeTo.home() },
    { label: badgeName, route: routeTo.badge(badgeKey) },
    { label: t('explore.review.sectionTitle', { section: sectionName }) },
  ];
  const toBadge = <button type="button" class="kth-btn explore-btn" onClick={() => nav.go(routeTo.badge(badgeKey))}>{t('explore.review.toBadge', { badge: badgeName })}</button>;

  let body;
  if (phase.kind === 'loading') body = <p role="status" class="explore-section__note">{t('explore.section.loading')}</p>;
  else if (phase.kind === 'notDue') {
    body = (
      <div class="explore-section__card">
        <p role="status">{phase.waiting ? waitingText(t, phase.waiting, wctx) : phase.allDone ? t('explore.review.allDone') : t('explore.review.nothingDue')}</p>
        <div class="explore-section__row">{toBadge}</div>
      </div>
    );
  } else if (phase.kind === 'error') {
    body = <div class="explore-section__card"><p role="alert">{t('explore.review.openFailed')}</p><div class="explore-section__row">{toBadge}</div></div>;
  } else if (phase.kind === 'saving') body = <p role="status" class="explore-section__note">{t('explore.review.finishing')}</p>;
  else if (phase.kind === 'saveFailed') {
    const run = phase.run;
    body = (
      <div class="explore-section__card">
        <p role="alert">{t('explore.review.finishFailed')}</p>
        <div class="explore-section__row"><button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={() => finish(run)}>{t('explore.section.retry')}</button></div>
      </div>
    );
  } else if (phase.kind === 'done') {
    body = (
      <div class="explore-section__card">
        <h2 class="explore-section__done-title" tabIndex={-1} ref={heading}>{t('explore.review.done')}</h2>
        {/* rtl-physical: "right" is a score count, not a CSS property */}
        <p>{t('explore.review.result', { right: phase.right, asked: phase.asked })}</p>
        {phase.next === 'allDone' ? <p>{t('explore.review.allDone')}</p> : phase.next ? <p>{waitingText(t, phase.next, wctx)}</p> : null}
        <div class="explore-section__row">{toBadge}</div>
      </div>
    );
  } else {
    const run = phase.run;
    body = (
      <ReviewPlayer
        key="play" run={run} labels={labels} versesOf={versesOfFn(ctl)}
        progress={() => run.counter()}
        onFinished={() => finish(run)}
        note={t('explore.review.about', { minutes: run.minutes })}
      />
    );
  }
  return (
    <div class="explore-section">
      <Crumbs items={crumbs} nav={nav} />
      {body}
    </div>
  );
}
