import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore, QuizPractice } from '@bible/core/browser';
import { appRegistry } from '../../host/appHost';
import { getLocalizedBookName } from '../../utils/bookNames';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { PageNotFound } from './SectionPage';
import { StepEnd } from './StepEnd';
import { StepQuestion, questionIsBlank } from './StepQuestion';
import { StepReadingCard } from './StepReading';
import { useQuestionLabelsR2 } from './questionLabelsR2';
import { stepTitleKey } from './questionPrompts';
import { useAutoAdvance } from './useAutoAdvance';
import { useController } from './useController';
import { useQuestionDetail, versesOfFn } from './useQuestionDetail';
import { waitingCtx, waitingText } from './waitingText';

export interface StepPageProps { ctl: Explore.ExploreController; nav: ExploreNav; badgeKey: string; sectionKey: string; stepKey: string; mode: 'play' | 'replay' | 'testout' }

type Stage =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'held'; waiting: Explore.Waiting | null }
  | { kind: 'afterOthers' }
  | { kind: 'blocked' }
  | { kind: 'play' }
  | { kind: 'saving' }
  | { kind: 'saveFailed' }
  | { kind: 'testFailed'; right: number; total: number }
  | { kind: 'end'; outcome: Explore.StepOutcome; next: string | null; waiting: Explore.Waiting | null };

/** One step: the questions, one at a time, then the end screen. The page of a step that does not exist is "not found". */
export function StepPage(props: StepPageProps) {
  const { ctl, nav, badgeKey, sectionKey, stepKey, mode } = props;
  const { t } = useTranslation();
  useController(ctl);
  const badge = ctl.badge(badgeKey);
  const section = badge?.def.sections.find((s) => s.key === sectionKey);
  const step = section?.steps?.find((s) => s.key === stepKey);
  if (!badge || !section || !step) return <PageNotFound nav={nav} text={t('explore.section.notFound')} />;
  return <StepBody key={`${badgeKey}/${sectionKey}/${stepKey}/${mode}`} {...props} />;
}

function StepBody({ ctl, nav, badgeKey, sectionKey, stepKey, mode }: StepPageProps) {
  const { t, i18n } = useTranslation();
  const labels = useQuestionLabelsR2();
  const badge = ctl.badge(badgeKey)!;
  const section = badge.def.sections.find((s) => s.key === sectionKey)!;
  const step = section.steps!.find((s) => s.key === stepKey)!;
  const bookName = getLocalizedBookName;
  const sectionName = Explore.sectionTitle(badge, section, bookName);
  const stepIndex = (section.steps ?? []).findIndex((s) => s.key === stepKey);
  const [listType, setListType] = useState<'events' | 'thoughts' | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void ctl.sectionContent(badgeKey, sectionKey).then((c) => { if (live) setListType(c?.list?.type); }, () => undefined);
    return () => { live = false; };
  }, [ctl, badgeKey, sectionKey]);
  const madeKey = Explore.titleKeyOf({ stage: step.stage, ...(step.recipe ? { recipe: step.recipe } : {}) }, listType) as { titleKey?: string };
  const stepName = badge.strings.steps?.[`${sectionKey}/${stepKey}`]?.title
    ?? (section.steps?.every((s) => s.fill.length === 0) && madeKey.titleKey ? t(stepTitleKey(madeKey.titleKey)) : t('explore.section.stepFallback', { n: stepIndex + 1 }));
  const ctx = useMemo(() => waitingCtx(ctl, badgeKey, i18n?.language ?? 'en', bookName), [ctl, badgeKey, i18n?.language]);

  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [, setTick] = useState(0);
  const [answered, setAnswered] = useState(false);
  const [given, setGiven] = useState<Explore.PlayAnswer | null>(null);
  const [count, setCount] = useState(0);
  const run = useRef<Explore.StepRun | null>(null);
  const nextBtn = useRef<HTMLButtonElement>(null);
  const focusNext = useRef(false);
  const [announce, setAnnounce] = useState('');

  const toSection = () => nav.go(routeTo.section(badgeKey, sectionKey));
  const toBadge = () => nav.go(routeTo.badge(badgeKey));
  const here = (m: StepPageProps['mode']) => routeTo.step(badgeKey, sectionKey, stepKey, m);
  // The section's steps in order, without those this language or Bible version cannot make: Previous / Next step.
  const skipped = ctl.skippedKeys(badgeKey);
  const order = [...(section.steps ?? [])].sort((a, z) => a.sortOrder - z.sortOrder).filter((s) => s.key === stepKey || !(skipped.has(`${sectionKey}/${s.key}`) || skipped.has(s.key)));
  const at = order.findIndex((s) => s.key === stepKey);
  const prevStep = at > 0 ? order[at - 1]!.key : null;
  const nextStep = at >= 0 && at < order.length - 1 ? order[at + 1]!.key : null;
  // A sibling step replaces this entry, so Back still goes to the page that opened the step.
  const toStep = (key: string) => nav.replace(routeTo.step(badgeKey, sectionKey, key));
  const startOver = async () => {
    try { await ctl.startStepOver(badgeKey, sectionKey, stepKey); } catch { /* the place stays; the run goes on */ return; }
    setAttempt((n) => n + 1);
  };

  // What comes after a step: the next open step of the section (or none), and the section's waiting line.
  const after = async (): Promise<{ next: string | null; waiting: Explore.Waiting | null }> => {
    try {
      const m = await ctl.sectionModel(badgeKey, sectionKey);
      const next = m?.continue && m.continue.step !== stepKey ? m.continue.step : null;
      return { next, waiting: m?.waiting ?? null };
    } catch { return { next: null, waiting: null }; }
  };

  // Open the run. A finished step in play mode opens as a replay; a held or not yet open one says so.
  useEffect(() => {
    let live = true;
    run.current = null;
    setStage({ kind: 'loading' });
    setAnswered(false);
    setGiven(null);
    setCount(0);
    (async () => {
      if (mode === 'play' && ctl.progress.steps.has(Explore.stepKey(badgeKey, sectionKey, stepKey))) { nav.replace(here('replay')); return; }
      try {
        const r = await ctl.openStep(badgeKey, sectionKey, stepKey, { replay: mode === 'replay', testOut: mode === 'testout' });
        if (!live) return;
        run.current = r;
        if (r.skipped) { await finish(r, true); return; }
        if (r.finished) { await finish(r, false); return; }
        setStage({ kind: 'play' });
      } catch (e) {
        if (!live) return;
        if (e instanceof Explore.StepNotOpenError) {
          if (e.reason === 'afterOthers') { setStage({ kind: 'afterOthers' }); return; }
          const m = await ctl.sectionModel(badgeKey, sectionKey).catch(() => null);
          if (live) setStage({ kind: 'held', waiting: m?.waiting ?? null });
        } else if (e instanceof Explore.TestOutNotAllowedError) setStage({ kind: 'blocked' });
        else setStage({ kind: 'error' });
      }
    })();
    return () => { live = false; };
  }, [ctl, badgeKey, sectionKey, stepKey, mode, attempt, ctl.translation()]);

  const finish = async (r: Explore.StepRun, quiet: boolean) => {
    setStage({ kind: 'saving' });
    try {
      const outcome = await r.finish();
      // rtl-physical: "right" is a score count, not a CSS property
      if (mode === 'testout' && r.testOutFailed) { setStage({ kind: 'testFailed', right: outcome.right, total: outcome.asked }); return; }
      const a = await after();
      if (quiet) { if (a.next) nav.replace(routeTo.step(badgeKey, sectionKey, a.next)); else nav.replace(routeTo.section(badgeKey, sectionKey)); return; }
      setStage({ kind: 'end', outcome, next: a.next, waiting: outcome.sectionDone || a.waiting ? a.waiting : null });
    } catch {
      setStage({ kind: 'saveFailed' });
    }
  };

  // Busy while a question is on screen, so the app stays mounted.
  const playing = stage.kind === 'play';
  useEffect(() => { appRegistry.setBusy('explore', playing); }, [playing]);
  useEffect(() => () => appRegistry.setBusy('explore', false), []);

  const r = run.current;
  const q = playing && r ? r.current() : null;
  const counter = r && playing ? r.counter() : null;
  const more = playing && r?.phase === 'more';
  const token = `${count}:${q?.id ?? ''}`;
  const detail = useQuestionDetail(versesOfFn(ctl), q, token);
  const { auto, area } = useAutoAdvance({ token, question: q, answer: answered ? given : null, advance: () => advance() });

  // Announce the question number politely.
  useEffect(() => {
    if (!playing || !counter) return;
    setAnnounce(more ? t('explore.step.announceMore') : t('explore.step.announce', { n: counter.position, total: counter.total }));
  }, [playing, count, more]);

  // After the answer, focus moves to Next (the feedback itself is announced by the question).
  useEffect(() => {
    if (answered && focusNext.current) { focusNext.current = false; nextBtn.current?.focus({ preventScroll: true }); }
  }, [answered]);

  const refText = (vs: Explore.VerseRange[]): string | undefined => {
    const s = vs.map((v) => QuizPractice.fullLabel(v, bookName)).join('; ');
    return s || undefined;
  };

  const onAnswer = (a: Explore.PlayAnswer) => {
    if (!r) return;
    r.answer(a);
    setAnswered(true);
    setGiven({ firstTry: a.firstTry });
    // The question's own live text goes with it when the next question comes; this region stays.
    if (a.firstTry && !q?.explain) setAnnounce(labels.announceRight);
  };
  const advance = () => {
    if (!r) return;
    r.next();
    setAnswered(false);
    setGiven(null);
    setCount((n) => n + 1);
    setTick((n) => n + 1);
    if (r.finished) void finish(r, false);
  };
  const skipBroken = () => { if (!r) return; r.answer({ firstTry: false }); advance(); };

  // One tap to the badge's sections or the section's steps, from anywhere in the step.
  const crumbBack = (
    <nav class="kth-crumbs explore-step__crumbs" aria-label={t('explore.crumbs.label')}>
      <ol class="kth-crumbs__list">
        <li class="kth-crumbs__item"><button type="button" class="kth-crumbs__link" data-fk="step-badge" onClick={toBadge}>{Explore.badgeTitle(badge, bookName)}</button></li>
        <li class="kth-crumbs__item kth-crumbs__sep" aria-hidden="true">{'\u203A'}</li>
        <li class="kth-crumbs__item"><button type="button" class="kth-crumbs__link explore-step__back" data-fk="step-section" onClick={toSection} aria-label={t('explore.step.back', { section: sectionName })}>{sectionName}</button></li>
      </ol>
    </nav>
  );
  const stepNav = order.length > 1 && at >= 0 ? (
    <nav class="explore-step__steps" aria-label={t('explore.step.stepsNav')}>
      <button type="button" class="kth-btn kth-btn--ghost explore-step__prev" data-fk="prev-step" disabled={!prevStep} aria-label={t('explore.step.prevStep')} title={t('explore.step.prevStep')} onClick={() => prevStep && toStep(prevStep)}>
        <span class="explore-step__chev" aria-hidden="true">{'\u2039'}</span>
      </button>
      <span class="explore-step__where">{t('explore.step.stepOf', { n: at + 1, total: order.length })}</span>
      <button type="button" class="kth-btn kth-btn--ghost explore-step__nextstep" data-fk="next-step" disabled={!nextStep} aria-label={t('explore.step.nextStep')} title={t('explore.step.nextStep')} onClick={() => nextStep && toStep(nextStep)}>
        <span class="explore-step__chev explore-step__chev--fwd" aria-hidden="true">{'\u203A'}</span>
      </button>
    </nav>
  ) : null;
  const heading = <h1 class="kth-visually-hidden" tabIndex={-1}>{stepName}</h1>;
  const shell = (body: preact.ComponentChildren, withSteps = true) => (
    <div class="explore-section explore-step">
      <div class="explore-step__head">{crumbBack}</div>
      {withSteps ? stepNav : null}
      {heading}
      {body}
    </div>
  );
  const message = (text: string, role: 'status' | 'alert' = 'status', actions?: preact.ComponentChildren) => shell(
    <div class="explore-section__card">
      <p role={role} class="explore-section__note">{text}</p>
      <div class="explore-section__row">{actions}<button type="button" class="kth-btn" onClick={toSection}>{t('explore.step.toSection')}</button></div>
    </div>,
  );

  switch (stage.kind) {
    case 'loading': return shell(<p role="status" class="explore-section__note">{t('explore.step.loading')}</p>);
    case 'saving': return shell(<p role="status" class="explore-section__note">{t('explore.step.loading')}</p>);
    case 'error': return message(t('explore.step.loadError'), 'alert', <button type="button" class="kth-btn kth-btn--primary" onClick={() => setAttempt((n) => n + 1)}>{t('explore.step.retry')}</button>);
    case 'saveFailed': return message(t('explore.step.saveFailed'), 'alert');
    case 'afterOthers': return message(t('explore.section.checkAfterOthers'));
    case 'held': return shell(
      <div class="explore-section__card">
        <h2 class="explore-end__title">{t('explore.step.heldTitle')}</h2>
        {stage.waiting ? <p role="status">{waitingText(t, stage.waiting, ctx)}</p> : null}
        <div class="explore-section__row"><button type="button" class="kth-btn kth-btn--primary" onClick={toSection}>{t('explore.step.toSection')}</button></div>
      </div>,
    );
    case 'blocked': return message(t('explore.step.testoutBlocked'), 'status', <button type="button" class="kth-btn kth-btn--primary" onClick={() => nav.replace(here('play'))}>{t('explore.step.playStep')}</button>);
    case 'testFailed': return shell(
      <div class="explore-section__card" role="status">
        <h2 class="explore-end__title">{t('explore.step.testoutFailed')}</h2>
        {/* rtl-physical: "right" is a score count, not a CSS property */}
        <p>{t('explore.step.testoutFailedNote', { right: stage.right, total: stage.total })}</p>
        <div class="explore-section__row"><button type="button" class="kth-btn kth-btn--primary" data-fk="start-step" onClick={() => nav.replace(here('play'))}>{t('explore.step.startStep')}</button></div>
      </div>,
    );
    case 'end': {
      const { outcome, next, waiting } = stage;
      return shell(
        <StepEnd
          outcome={outcome} hasNext={next !== null}
          reviewLine={waiting && (outcome.sectionDone || waiting.kind === 'reviewNotDue') ? waitingText(t, waiting, ctx) : null}
          onNext={() => nav.replace(routeTo.step(badgeKey, sectionKey, next!))}
          onPlayAgain={() => (mode === 'replay' ? setAttempt((n) => n + 1) : nav.replace(here('replay')))}
          onSection={toSection}
        />,
        false,
      );
    }
    case 'play': break;
  }

  if (!r || !q || !counter) return shell(<p role="status" class="explore-section__note">{t('explore.step.loading')}</p>);
  // Distinct questions answered over the fixed total: a returning question never moves the bar back.
  const pct = Math.max(0, Math.min(100, Math.round((100 * counter.done) / Math.max(1, counter.total))));
  const info = r.info();
  const canKnow = mode === 'play' && counter.position === 1 && !answered && !!info?.own && !r.resumed && count === 0 && ctl.canTestOut(badgeKey, sectionKey, stepKey);
  const blank = questionIsBlank(q);

  return (
    <div class="explore-section explore-step">
      <div class="explore-step__head">
        {crumbBack}
        <span class="explore-step__count">{t('explore.step.of', { n: counter.position, total: counter.total })}</span>
      </div>
      {stepNav}
      {heading}
      <div class="explore-stepbar" role="progressbar" aria-label={t('explore.step.barLabel', { n: counter.position, total: counter.total })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <span class="explore-stepbar__fill" style={{ inlineSize: `${pct}%` }} />
      </div>
      <p class="kth-visually-hidden" role="status" aria-live="polite">{announce}</p>
      {mode === 'replay' ? <p class="explore-section__note explore-step__note">{t('explore.step.replayNote')}</p> : null}
      {mode === 'testout' ? <p class="explore-section__note explore-step__note">{t('explore.step.testoutNote')}</p> : null}
      {mode === 'play' && r.resumed && count === 0 ? (
        <div class="explore-step__resumed" role="status">
          <span>{t('explore.step.resumedNote')}</span>
          <button type="button" class="kth-btn kth-btn--ghost" data-fk="start-over" onClick={() => void startOver()}>{t('explore.step.startOver')}</button>
        </div>
      ) : null}
      {more ? <p class="explore-step__phase" data-fk="more">{t('explore.step.moreOnPart')}</p> : null}
      {mode !== 'testout' && counter.position === 1 && count === 0 && !answered && !r.resumed ? <StepReadingCard section={section} step={step} title={stepName} /> : null}
      <div class="explore-section__card explore-player" ref={area}>
        {blank ? (
          <div class="explore-section__missing">
            <p role="alert">{t('explore.step.missingQuestion')}</p>
            <button type="button" class="kth-btn" onClick={skipBroken}>{t('explore.step.skipQuestion')}</button>
          </div>
        ) : (
          <StepQuestion
            key={`${count}:${q.id}`} question={q} labels={labels} seed={r.seed + count}
            {...(refText(q.verses) ? { reference: refText(q.verses)! } : {})}
            onAnswer={onAnswer} {...(detail ? { detail } : {})}
            onFeedbackShown={() => { focusNext.current = true; }}
          />
        )}
        {canKnow && !blank ? (
          <div class="explore-step__know"><button type="button" class="kth-btn kth-btn--ghost" data-fk="know" onClick={() => nav.replace(here('testout'))}>{t('explore.step.knowIt')}</button></div>
        ) : null}
      </div>
      {answered && !auto ? (
        <div class="explore-bar">
          <button type="button" class="kth-btn kth-btn--primary explore-bar__main" ref={nextBtn} data-fk="next" onClick={advance}>{t('explore.step.next')}</button>
        </div>
      ) : null}
    </div>
  );
}
