import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore, QuizPractice } from '@bible/core/browser';
import { appRegistry } from '../../host/appHost';
import { getLocalizedBookName } from '../../utils/bookNames';
import { Crumbs } from './Crumbs';
import { ProgressRing } from './Marks';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { PageNotFound, openReadingInBible } from './SectionPage';
import { StepCard } from './StepCard';
import { StepEnd } from './StepEnd';
import { StepQuestion, questionIsBlank } from './StepQuestion';
import { StudySheet } from './StudySheet';
import type { StudyTab } from './StudySheet';
import { stepName as nameOfStep, stepPurposeKey, useListType } from './stepNames';
import { useQuestionLabelsR2 } from './questionLabelsR2';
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
  | { kind: 'finished' }
  | { kind: 'play' }
  | { kind: 'saving' }
  | { kind: 'saveFailed' }
  | { kind: 'testFailed'; right: number; total: number }
  | { kind: 'end'; outcome: Explore.StepOutcome; next: string | null; waiting: Explore.Waiting | null };

/** One step: the opening card, the questions one at a time, then the end screen. The page of a step that does not exist is "not found". */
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
  const badgeName = Explore.badgeTitle(badge, bookName);
  const sectionName = Explore.sectionTitle(badge, section, bookName);
  const listType = useListType(ctl, badgeKey, sectionKey);
  const stepName = nameOfStep(t, badge, section, step, listType);
  const purposeKey = stepPurposeKey(step.stage, listType);
  const reading = Explore.stepReading(section, step);
  const ctx = useMemo(() => waitingCtx(ctl, badgeKey, i18n?.language ?? 'en', bookName), [ctl, badgeKey, i18n?.language]);

  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [, setTick] = useState(0);
  const [answered, setAnswered] = useState(false);
  const [given, setGiven] = useState<Explore.PlayAnswer | null>(null);
  const [count, setCount] = useState(0);
  const [started, setStarted] = useState(false);
  const [study, setStudy] = useState<{ tab: StudyTab; flagged: boolean } | null>(null);
  const [percent, setPercent] = useState(0);
  const run = useRef<Explore.StepRun | null>(null);
  const nextBtn = useRef<HTMLButtonElement>(null);
  const studyBtn = useRef<HTMLButtonElement>(null);
  const focusNext = useRef(false);
  const skipIntro = useRef(false);
  // The question the Study sheet was opened over, unanswered: it counts as answered and comes back once.
  const studiedToken = useRef('');
  const [announce, setAnnounce] = useState('');

  const toSection = () => nav.go(routeTo.section(badgeKey, sectionKey));
  const here = (m: StepPageProps['mode']) => routeTo.step(badgeKey, sectionKey, stepKey, m);
  const startOver = async () => {
    try { await ctl.startStepOver(badgeKey, sectionKey, stepKey); } catch { /* the place stays; the run goes on */ return; }
    skipIntro.current = true;
    setAttempt((n) => n + 1);
  };

  // The share toward the next star or patch, for the small circle; read again when a step ends.
  const refreshPercent = () => { void ctl.sectionModel(badgeKey, sectionKey).then((m) => { if (m) setPercent(m.percent); }, () => undefined); };
  useEffect(refreshPercent, [ctl, badgeKey, sectionKey]);

  // What comes after a step: the next open step of the section (or none), and the section's waiting line.
  const after = async (): Promise<{ next: string | null; waiting: Explore.Waiting | null }> => {
    try {
      const m = await ctl.sectionModel(badgeKey, sectionKey);
      if (m) setPercent(m.percent);
      const next = m?.continue && m.continue.step !== stepKey ? m.continue.step : null;
      return { next, waiting: m?.waiting ?? null };
    } catch { return { next: null, waiting: null }; }
  };

  // Open the run. A finished step in play mode shows its card (best score, Play again); a held or not yet open one says so.
  useEffect(() => {
    let live = true;
    run.current = null;
    setStage({ kind: 'loading' });
    setAnswered(false);
    setGiven(null);
    setCount(0);
    setStarted(false);
    (async () => {
      if (mode === 'play' && ctl.progress.steps.has(Explore.stepKey(badgeKey, sectionKey, stepKey))) { setStage({ kind: 'finished' }); return; }
      try {
        const r = await ctl.openStep(badgeKey, sectionKey, stepKey, { replay: mode === 'replay', testOut: mode === 'testout' });
        if (!live) return;
        run.current = r;
        if (r.skipped) { await finish(r, true); return; }
        if (r.finished) { await finish(r, false); return; }
        setStarted(mode !== 'play' || r.resumed || skipIntro.current);
        skipIntro.current = false;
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
  const q = playing && r && started ? r.current() : null;
  const counter = r && playing ? r.counter() : null;
  const token = `${count}:${q?.id ?? ''}`;
  const detail = useQuestionDetail(versesOfFn(ctl), q, token);
  const { auto, area } = useAutoAdvance({ token, question: q, answer: answered ? given : null, advance: () => advance() });

  // Announce the question number politely.
  useEffect(() => {
    if (!playing || !counter || !started) return;
    setAnnounce(t('explore.step.announce', { n: counter.position, total: counter.total }));
  }, [playing, count, started]);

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
    const studied = studiedToken.current === token;
    const full: Explore.PlayAnswer = studied ? { ...a, studied: true } : a;
    r.answer(full);
    setAnswered(true);
    setGiven(full);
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

  const textTab: StudyTab = step.stage === 'verses' ? 'keyVerses' : 'passage';
  const openStudy = (tab: StudyTab) => {
    // Only an open question behind the sheet is flagged: the opening card and the end screen flag nothing.
    const flagged = playing && started && !!q && !answered;
    if (flagged) studiedToken.current = token;
    setStudy({ tab, flagged: flagged || studiedToken.current === token });
  };
  const closeStudy = () => {
    setStudy(null);
    requestAnimationFrame(() => studyBtn.current?.focus({ preventScroll: true }));
  };
  const openBible = (ranges?: Explore.VerseRange[]) => openReadingInBible({ ranges: ranges ?? reading?.ranges ?? section.ranges }, { title: stepName });

  const nextLevel = Explore.nextLevel(badge.def, ctl.progress);
  const ringKey = nextLevel && nextLevel.level >= 3 ? 'explore.step.ringGold' : nextLevel && nextLevel.level === 2 ? 'explore.step.ringSilver' : 'explore.step.ring';
  const crumbs = [
    { label: t('explore.crumbs.home'), route: routeTo.home() },
    { label: badgeName, route: routeTo.badge(badgeKey) },
    { label: sectionName, route: routeTo.section(badgeKey, sectionKey) },
    { label: stepName },
  ];
  const bar = playing && started && counter ? Math.max(0, Math.min(100, Math.round((100 * counter.done) / Math.max(1, counter.total)))) : null;

  const shell = (body: preact.ComponentChildren, o: { bar?: boolean } = {}) => (
    <div class={`explore-section explore-step${o.bar ? ' explore-step--bar' : ''}`}>
      <Crumbs items={crumbs} nav={nav} noHeading />
      <div class="explore-stephead">
        <ProgressRing percent={percent} label={t(ringKey, { name: badgeName, percent })} />
        <div class="explore-stephead__names">
          <span class="explore-stephead__section">{sectionName}</span>
          <h1 class="explore-stephead__step" tabIndex={-1}>{stepName}</h1>
        </div>
        {/* "I know this part" is answered without help. */}
        {mode === 'testout' ? null : <button type="button" class="kth-btn explore-stephead__study" ref={studyBtn} data-fk="study" onClick={() => openStudy(step.stage === 'outline' ? 'outline' : textTab)}>{t('explore.step.study')}</button>}
      </div>
      {bar !== null && counter ? (
        <div class="explore-stepprogress">
          <div class="explore-stepbar" role="progressbar" aria-label={t('explore.step.barLabel', { n: counter.position, total: counter.total })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={bar}>
            <span class="explore-stepbar__fill" style={{ inlineSize: `${bar}%` }} />
          </div>
          <span class="explore-stepprogress__count">{t('explore.step.of', { n: counter.position, total: counter.total })}</span>
        </div>
      ) : null}
      {body}
      {study ? (
        <StudySheet
          ctl={ctl} badgeKey={badgeKey} sectionKey={sectionKey} stepKey={stepKey} title={`${t('explore.study.title')}: ${sectionName}`}
          initialTab={study.tab} comesBack={study.flagged} onClose={closeStudy} onOpenBible={openBible}
        />
      ) : null}
    </div>
  );
  const message = (text: string, role: 'status' | 'alert' = 'status', actions?: preact.ComponentChildren) => shell(
    <div class="explore-section__card">
      <p role={role} class="explore-section__note">{text}</p>
      <div class="explore-section__row">{actions}<button type="button" class="kth-btn" onClick={toSection}>{t('explore.step.toSection')}</button></div>
    </div>,
  );
  const card = (o: { reason?: string; best?: number; perfect?: boolean; start?: () => void; again?: () => void; know?: boolean }) => (
    <StepCard
      purpose={purposeKey ? t(purposeKey) : null} reading={reading}
      {...(o.reason ? { reason: o.reason } : {})} {...(o.best !== undefined ? { best: o.best } : {})} {...(o.perfect ? { perfect: true } : {})}
      {...(o.start ? { onStart: o.start } : {})} {...(o.again ? { onPlayAgain: o.again } : {})}
      {...(o.know ? { onKnow: () => nav.replace(here('testout')) } : {})}
      onReadHere={() => openStudy(textTab)} onOpenBible={() => openBible()}
    />
  );

  switch (stage.kind) {
    case 'loading': return shell(<p role="status" class="explore-section__note">{t('explore.step.loading')}</p>);
    case 'saving': return shell(<p role="status" class="explore-section__note">{t('explore.step.loading')}</p>);
    case 'error': return message(t('explore.step.loadError'), 'alert', <button type="button" class="kth-btn kth-btn--primary" onClick={() => setAttempt((n) => n + 1)}>{t('explore.step.retry')}</button>);
    case 'saveFailed': return message(t('explore.step.saveFailed'), 'alert', run.current ? <button type="button" class="kth-btn kth-btn--primary" onClick={() => void finish(run.current!, false)}>{t('explore.step.retry')}</button> : undefined);
    case 'afterOthers': return shell(card({ reason: t('explore.section.checkAfterOthers') }));
    case 'held': return shell(card({ reason: stage.waiting ? waitingText(t, stage.waiting, ctx) : t('explore.step.heldTitle') }));
    case 'finished': {
      const best = Explore.bestStepScore(badgeKey, sectionKey, stepKey, ctl.progress);
      return shell(card({ ...(best !== undefined ? { best, perfect: Explore.isPerfect(best) } : {}), again: () => nav.replace(here('replay')) }));
    }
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
      );
    }
    case 'play': break;
  }

  if (!r) return shell(<p role="status" class="explore-section__note">{t('explore.step.loading')}</p>);
  if (!started) {
    return shell(card({ start: () => setStarted(true), know: mode === 'play' && ctl.canTestOut(badgeKey, sectionKey, stepKey) }));
  }
  if (!q || !counter) return shell(<p role="status" class="explore-section__note">{t('explore.step.loading')}</p>);
  const blank = questionIsBlank(q);
  const barShown = answered && !auto;

  return shell(
    <>
      <p class="kth-visually-hidden" role="status" aria-live="polite">{announce}</p>
      {mode === 'replay' ? <p class="explore-section__note explore-step__note">{t('explore.step.replayNote')}</p> : null}
      {mode === 'testout' ? <p class="explore-section__note explore-step__note">{t('explore.step.testoutNote')}</p> : null}
      {mode === 'play' && r.resumed && count === 0 ? (
        <div class="explore-step__resumed" role="status">
          <span>{t('explore.step.resumedNote')}</span>
          <button type="button" class="kth-btn kth-btn--ghost" data-fk="start-over" onClick={() => void startOver()}>{t('explore.step.startOver')}</button>
        </div>
      ) : null}
      {r.info()?.returning && !answered ? <p class="explore-section__note explore-step__again" data-fk="again">{t('explore.step.again')}</p> : null}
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
      </div>
      {barShown ? (
        <div class="explore-bar">
          <button type="button" class="kth-btn kth-btn--primary explore-bar__main" ref={nextBtn} data-fk="next" onClick={advance}>{t('explore.step.next')}</button>
        </div>
      ) : null}
    </>,
    { bar: barShown },
  );
}
