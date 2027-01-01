import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { AwardScreen } from './AwardScreen';
import { Crumbs } from './Crumbs';
import { ReviewPlayer } from './ReviewPlayer';
import { versesOfFn } from './useQuestionDetail';
import { dayRefOf, stageErrorWaiting } from './ReviewSupport';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { useController } from './useController';
import { useQuestionLabelsR2 } from './questionLabelsR2';
import { waitingCtx, waitingText } from './waitingText';

export interface StagePageProps { ctl: Explore.ExploreController; nav: ExploreNav; badgeKey: string; level: number; stage: number; practise: boolean }

type Phase =
  | { kind: 'loading' }
  | { kind: 'intro'; run: Explore.StageRun }
  | { kind: 'play'; run: Explore.StageRun }
  | { kind: 'saving'; run: Explore.StageRun }
  | { kind: 'saveFailed'; run: Explore.StageRun }
  | { kind: 'closed'; waiting: Explore.Waiting | null; passed: boolean }
  | { kind: 'error' }
  | { kind: 'end'; out: Explore.StageOutcome; next: Explore.Waiting | 'nextOpen' | null };

export function StagePage(props: StagePageProps) {
  const { t } = useTranslation();
  useController(props.ctl);
  const b = props.ctl.badge(props.badgeKey);
  if (!b || !b.def.levels.some((l) => l.level === props.level)) {
    return (
      <div class="explore-page">
        <p>{t('explore.notFound.badge')}</p>
        <button type="button" class="kth-btn explore-btn" onClick={() => props.nav.go(routeTo.home())}>{t('explore.notFound.home')}</button>
      </div>
    );
  }
  return <StageBody key={`${props.badgeKey}/${props.level}/${props.stage}/${props.practise}`} {...props} />;
}

/** What follows a passed part that is not the last: when the next one opens (or that it is open now). */
function afterPass(ctl: Explore.ExploreController, badge: string, level: number, stage: number): Explore.Waiting | 'nextOpen' | null {
  const stages = (ctl.badgeModel(badge)?.stages ?? []).filter((s) => s.level === level);
  const passed = stages.filter((s) => s.state === 'passed').length;
  const next = stages.find((s) => s.stage > stage && s.state !== 'passed');
  if (!next) return null;
  if (next.state === 'waiting' && next.opens) return { kind: 'stageNext', level, stage: next.stage, passed, opens: next.opens };
  if (next.state === 'open') return 'nextOpen';
  if (next.state === 'locked' && next.reason === 'reviews') {
    const w = ctl.badgeModel(badge)?.waiting;
    if (w && (w.kind === 'reviewNotDue' || w.kind === 'reviewReady')) return w;
  }
  if (next.state === 'locked' && next.reason) return { kind: 'stageLocked', level, stage: next.stage, reason: next.reason };
  return null;
}

function StageBody({ ctl, nav, badgeKey, level, stage, practise }: StagePageProps) {
  const { t, i18n } = useTranslation();
  const labels = useQuestionLabelsR2();
  const badge = ctl.badge(badgeKey)!;
  const badgeName = Explore.badgeTitle(badge, getLocalizedBookName);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const wctx = waitingCtx(ctl, badgeKey, i18n.language || 'en', getLocalizedBookName, Date.parse(ctl.nowIso()));

  useEffect(() => {
    let live = true;
    ctl.openStage(badgeKey, level, stage, { practise }).then(
      (run) => { if (live) setPhase({ kind: 'intro', run }); },
      (e: unknown) => {
        if (!live) return;
        if (e instanceof Explore.StageNotOpenError && e.state !== 'unknown') {
          setPhase({ kind: 'closed', waiting: stageErrorWaiting(ctl, badgeKey, level, e), passed: e.state === 'passed' });
        } else setPhase({ kind: 'error' });
      },
    );
    return () => { live = false; };
  }, [ctl, badgeKey, level, stage, practise, attempt]);

  useEffect(() => { if (phase.kind === 'end') heading.current?.focus({ preventScroll: true }); }, [phase.kind]);

  const finish = (run: Explore.StageRun) => {
    setPhase({ kind: 'saving', run });
    run.finish().then(
      (out) => setPhase({ kind: 'end', out, next: out.passed && !out.award && !out.practise ? afterPass(ctl, badgeKey, level, stage) : null }),
      () => setPhase({ kind: 'saveFailed', run }),
    );
  };
  const stop = (run: Explore.StageRun) => { void run.settled().then(() => nav.go(routeTo.badge(badgeKey))); };

  // The stored number of a stage is a key: people see its place, and none when the level has one review.
  const ofLevel = [...(ctl.badge(badgeKey)?.def.levels.find((l) => l.level === level)?.stages ?? [])].sort((a, z) => a.stage - z.stage);
  const placeOf = (n: number) => Math.max(1, ofLevel.findIndex((s) => s.stage === n) + 1);
  const title = level > 1 ? t('explore.stage.titleStar') : ofLevel.length === 1 ? t('explore.badge.stageReview') : t('explore.stage.title', { stage: placeOf(stage) });
  const crumbs = [
    { label: t('explore.crumbs.home'), route: routeTo.home() },
    { label: badgeName, route: routeTo.badge(badgeKey) },
    { label: title },
  ];
  const toBadge = <button type="button" class="kth-btn explore-btn" onClick={() => nav.go(routeTo.badge(badgeKey))}>{t('explore.review.toBadge', { badge: badgeName })}</button>;

  let body;
  if (phase.kind === 'loading') body = <p role="status" class="explore-section__note">{t('explore.section.loading')}</p>;
  else if (phase.kind === 'error') body = <div class="explore-section__card"><p role="alert">{t('explore.stage.openFailed')}</p><div class="explore-section__row">{toBadge}</div></div>;
  else if (phase.kind === 'closed') {
    body = (
      <div class="explore-section__card">
        <p role="status">{phase.passed ? t('explore.stage.alreadyPassed') : phase.waiting ? waitingText(t, phase.waiting, wctx) : t('explore.stage.notOpen')}</p>
        <div class="explore-section__row">{toBadge}</div>
      </div>
    );
  } else if (phase.kind === 'saving') body = <p role="status" class="explore-section__note">{t('explore.review.finishing')}</p>;
  else if (phase.kind === 'saveFailed') {
    const run = phase.run;
    body = (
      <div class="explore-section__card">
        <p role="alert">{t('explore.review.finishFailed')}</p>
        <div class="explore-section__row"><button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={() => finish(run)}>{t('explore.section.retry')}</button></div>
      </div>
    );
  } else if (phase.kind === 'intro') {
    const run = phase.run;
    const b = run.block();
    body = (
      <div class="explore-section__card">
        <p>{t('explore.stage.intro', { minutes: run.minutes, parts: b.of })}</p>
        <p>{t('explore.stage.canStop')}</p>
        {practise && <p>{t('explore.stage.practiseNote')}</p>}
        {run.resumed && <p role="status">{t('explore.stage.resumed', { n: b.n, of: b.of })}</p>}
        <div class="explore-section__row">
          <button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={() => setPhase({ kind: 'play', run })}>{run.resumed ? t('explore.stage.carryOn') : t('explore.stage.start')}</button>
          {toBadge}
        </div>
      </div>
    );
  } else if (phase.kind === 'end') {
    const o = phase.out;
    // rtl-physical: "right" is a score count, not a CSS property
    const score = <p>{t('explore.stage.score', { right: o.right, asked: o.asked, percent: o.percent })}</p>;
    if (o.award) {
      return (
        <div class="explore-section">
          <Crumbs items={crumbs} nav={nav} focusKey="award" />
          <AwardScreen ctl={ctl} nav={nav} badgeKey={badgeKey} level={level} score={o.award.score} questions={o.award.questions} parts={o.award.stages?.length} goingAgain={ctl.badgeModel(badgeKey)?.goingAgain} />
        </div>
      );
    }
    if (o.practise) {
      body = (
        <div class="explore-section__card">
          <h2 class="explore-section__done-title" tabIndex={-1} ref={heading}>{t('explore.stage.practiseDone')}</h2>
          {score}
          <p>{t('explore.stage.practiseNote')}</p>
          <div class="explore-section__row">
            <button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={() => { setPhase({ kind: 'loading' }); setAttempt((n) => n + 1); }}>{t('explore.stage.practiseAgain')}</button>
            {toBadge}
          </div>
        </div>
      );
    } else if (o.passed) {
      const next = phase.next;
      const nextStage = ctl.badgeModel(badgeKey)?.stages.find((s) => s.level === level && s.stage > stage && s.state === 'open');
      body = (
        <div class="explore-section__card">
          <h2 class="explore-section__done-title" tabIndex={-1} ref={heading}>{t('explore.stage.passedTitle', { stage: placeOf(stage) })}</h2>
          {score}
          {next === 'nextOpen' ? <p>{t('explore.stage.nextOpen', { stage: nextStage ? placeOf(nextStage.stage) : placeOf(stage) + 1 })}</p> : next ? <p>{waitingText(t, next, wctx)}</p> : null}
          <div class="explore-section__row">
            {next === 'nextOpen' && nextStage && (
              <button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={() => nav.replace(routeTo.stage(badgeKey, level, nextStage.stage))}>{t('explore.stage.startNext', { stage: placeOf(nextStage.stage) })}</button>
            )}
            {toBadge}
          </div>
        </div>
      );
    } else {
      const waiting: Explore.Waiting = {
        kind: 'stageNotPassed', level, stage, weak: o.weak,
        ...(o.weakOpensDay !== undefined ? { opens: dayRefOf(ctl, o.weakOpensDay) } : {}),
      };
      body = (
        <div class="explore-section__card">
          <h2 class="explore-section__done-title" tabIndex={-1} ref={heading}>{t('explore.stage.notPassedTitle')}</h2>
          {score}
          <p>{waitingText(t, waiting, wctx)}</p>
          <p>{t('explore.stage.practiseNote')}</p>
          <div class="explore-section__row">
            <button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={() => nav.replace(routeTo.stage(badgeKey, level, stage, true))}>{t('explore.stage.practiseNow')}</button>
            {toBadge}
          </div>
        </div>
      );
    }
  } else {
    const run = phase.run;
    body = (
      <ReviewPlayer
        key="play" run={run} labels={labels} versesOf={versesOfFn(ctl)}
        progress={() => run.counter()} blocks={() => run.block()}
        onFinished={() => finish(run)} onStop={() => stop(run)}
        {...(practise ? { note: t('explore.stage.practiseTag') } : {})}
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
