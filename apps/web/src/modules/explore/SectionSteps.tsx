import { useEffect, useMemo, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { ProgressBar } from '@bible/ui';
import { getLocalizedBookName } from '../../utils/bookNames';
import { stepTitleKey } from './questionPrompts';
import { Crumbs, PageTitle } from './Crumbs';
import { Mark } from './Marks';
import type { MarkState } from './Marks';
import { routeFromHash } from './exploreNav';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { stepPurposeKey } from './stepNames';
import { PerfectMark } from './StepMarks';
import { StepReadingLine } from './StepReading';
import { StepEnd } from './StepEnd';
import { takeStepEnded } from './stepEnded';
import { StudySheet } from './StudySheet';
import { useController } from './useController';
import { waitingCtx, waitingText } from './waitingText';

export interface SectionStepsProps {
  ctl: Explore.ExploreController;
  nav: ExploreNav;
  badgeKey: string;
  sectionKey: string;
  /** Open the given verses (default: the suggested reading) in the Bible. */
  onOpenBible: (ranges?: Explore.VerseRange[]) => void;
}

const markOf = (s: Explore.StepItem['state']): MarkState => (s === 'done' ? 'done' : s === 'inProgress' ? 'partly' : s === 'open' ? 'todo' : 'waiting');

/**
 * A section with steps: what is needed and how far along, Study and Open in Bible, then every step in order with its mark,
 * purpose, reading and score. After a step its result stands on top, with the next step as the main button. Every row opens (a waiting one says why); Continue sits at the bottom.
 */
export function SectionSteps({ ctl, nav, badgeKey, sectionKey, onOpenBible }: SectionStepsProps) {
  const { t, i18n } = useTranslation();
  useController(ctl);
  const badge = ctl.badge(badgeKey)!;
  const section = badge.def.sections.find((s) => s.key === sectionKey)!;
  const translation = ctl.translation();
  const [model, setModel] = useState<Explore.SectionModel | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [study, setStudy] = useState(false);
  // The step finished just now, if the page opens because of it.
  const [ended, setEnded] = useState(() => takeStepEnded(badgeKey, sectionKey));
  // Explore stays mounted behind another app: its message does not wait there.
  useEffect(() => {
    if (!ended) return undefined;
    const left = () => { if (routeFromHash() === null) setEnded(null); };
    window.addEventListener('app-route', left);
    return () => window.removeEventListener('app-route', left);
  }, [ended]);

  useEffect(() => {
    let live = true;
    setFailed(false);
    ctl.sectionModel(badgeKey, sectionKey).then(
      (m) => { if (live) setModel(m); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [ctl, badgeKey, sectionKey, translation, attempt]);

  const bookName = getLocalizedBookName;
  const badgeName = Explore.badgeTitle(badge, bookName);
  const title = Explore.sectionTitle(badge, section, bookName);
  const ctx = useMemo(() => waitingCtx(ctl, badgeKey, i18n?.language ?? 'en', bookName), [ctl, badgeKey, i18n?.language]);
  const crumbs = [
    { label: t('explore.crumbs.home'), route: routeTo.home() },
    { label: badgeName, route: routeTo.badge(badgeKey) },
    { label: title },
  ];
  const stepTitle = (key: string, n: number): string => {
    const written = badge.strings.steps?.[`${sectionKey}/${key}`]?.title;
    if (written) return written;
    const k = model?.stages.flatMap((g) => g.steps).find((x) => x.key === key)?.titleKey;
    return k ? t(stepTitleKey(k)) : t('explore.section.stepFallback', { n });
  };

  const nextStep = model?.continue ? model.stages.flatMap((g) => g.steps).find((s) => s.key === model.continue!.step) : undefined;
  const sumNow = Explore.summarize(badge.def, ctl.progress);
  const locked = Explore.isLocked(badge.def, section, sumNow) ? section.after.find((a) => a.locked && sumNow.sections.get(a.section)?.state !== 'done') : undefined;
  const nameOf = (key: string) => stepTitle(key, (section.steps?.findIndex((x) => x.key === key) ?? 0) + 1);
  const openStep = (key: string, mode?: 'replay') => nav.go(routeTo.step(badgeKey, sectionKey, key, mode));
  const endMain = !ended || !model ? null
    : ended.kind === 'testFailed' ? { label: t('explore.step.startStep'), go: () => openStep(ended.step), fk: 'start-step' }
      : nextStep && !locked ? { label: t('explore.step.end.nextStepNamed', { title: nameOf(nextStep.key) }), go: () => openStep(nextStep.key), fk: 'next-step' }
        : model.state === 'done' ? { label: t('explore.section.backTo', { badge: badgeName }), go: () => nav.go(routeTo.badge(badgeKey)), fk: 'to-badge' } : null;
  const head = (
    <>
      <Crumbs items={crumbs} nav={nav} noHeading />
      <PageTitle text={title} />
      {ended ? (
        <StepEnd
          ended={ended} name={model ? nameOf(ended.step) : ''} main={endMain}
          reviewLine={ended.kind === 'done' && model?.waiting && (ended.outcome.sectionDone || model.waiting.kind === 'reviewNotDue') ? waitingText(t, model.waiting, ctx) : null}
          onPlayAgain={() => openStep(ended.step, 'replay')}
        />
      ) : null}
    </>
  );

  if (failed) {
    return (
      <div class="explore-section">
        {head}
        <p role="alert" class="explore-section__error">{t('explore.section.stepsLoadError')}</p>
        <div class="explore-section__row"><button type="button" class="kth-btn kth-btn--primary" onClick={() => setAttempt((n) => n + 1)}>{t('explore.section.retry')}</button></div>
      </div>
    );
  }
  if (!model) {
    return (
      <div class="explore-section">
        {head}
        <p role="status" class="explore-section__note">{t('explore.section.stepsLoading')}</p>
      </div>
    );
  }

  const flat = model.stages.flatMap((g) => g.steps);
  const numberOf = (key: string) => flat.findIndex((s) => s.key === key) + 1;
  const playable = flat.filter((s) => s.state !== 'skipped');
  const total = playable.length || model.stepsTotal;
  const done = model.state === 'done' ? total : Math.min(total, model.stepsDone);
  const cont = model.continue ? flat.find((s) => s.key === model.continue!.step) : undefined;
  const waitReview = model.waiting && (model.waiting.kind === 'reviewNotDue' || model.waiting.kind === 'reviewReady') ? model.waiting : null;

  const lockedBy = locked;
  const stepDef = (key: string) => section.steps?.find((x) => x.key === key);

  const row = (s: Explore.StepItem) => {
    const n = numberOf(s.key);
    const def = stepDef(s.key);
    const purpose = stepPurposeKey(s.stage, s.titleKey === 'orderThoughts' ? 'thoughts' : undefined);
    const note = s.state === 'skipped' ? t('explore.section.stepMark.skipped')
      : s.state === 'afterOthers' ? t('explore.section.checkAfterOthers')
        : s.state === 'held' && model.waiting?.kind === 'thirdSection' ? waitingText(t, model.waiting, ctx) : null;
    const part = s.state === 'inProgress' && s.resume ? s.resume : null;
    return (
      <li key={s.key} class={`explore-steprow explore-steprow--${s.state}`}>
        <button type="button" class="explore-steprow__body explore-steprow__btn" data-step={s.key} onClick={() => nav.go(routeTo.step(badgeKey, sectionKey, s.key))}>
          <span class="explore-steprow__mark"><Mark state={markOf(s.state)} share={part ? part.position / Math.max(1, part.total) : 0} size={28} /></span>
          <span class="explore-steprow__main">
            {s.stage === 'know' ? <span class="explore-steprow__label">{t('explore.section.closerLabel')}</span> : null}
            <span class="explore-steprow__title"><span class="explore-steprow__no" aria-hidden="true">{n}.</span> {stepTitle(s.key, n)}</span>
            {purpose ? <span class="explore-steprow__purpose">{t(purpose)}</span> : null}
            {def ? <StepReadingLine section={section} step={def} /> : null}
            {note ? <span class="explore-steprow__note">{note}</span> : null}
          </span>
          <span class="explore-steprow__meta">
            {part ? <span class="explore-steprow__part" data-part={`${part.position}/${part.total}`}>{t('explore.step.of', { n: part.position, total: part.total })}</span> : null}
            {s.best !== undefined ? <span class="explore-steprow__best">{t('explore.section.bestScore', { score: s.best })}</span> : null}
            {s.perfect ? <PerfectMark /> : null}
          </span>
        </button>
      </li>
    );
  };

  const continueLabel = cont ? t('explore.section.continueStep', { title: stepTitle(cont.key, numberOf(cont.key)) }) : null;
  const reading = Explore.readingRef(section, bookName);

  return (
    <div class="explore-section explore-section--steps">
      {head}
      <p class="explore-section__ref explore-small explore-muted">{reading}</p>
      <div class="explore-section__need" role="group" aria-label={t('explore.section.listLabel')}>
        {model.state === 'done'
          ? <p class="explore-section__needline"><b>{t('explore.badge.done')}</b></p>
          : <p class="explore-section__needline"><b>{t('explore.section.needsAll', { total, done })}</b></p>}
        <ProgressBar value={total ? (done / total) * 100 : 0} label={t('explore.section.needsAll', { total, done })} />
        {model.best !== undefined ? <p class="explore-small explore-muted">{t('explore.section.sectionBest', { score: model.best })} {model.perfect ? <PerfectMark /> : null}</p> : null}
      </div>
      <div class="explore-section__row">
        <button type="button" class="kth-btn explore-btn" data-fk="study" onClick={() => setStudy(true)}>{t('explore.section.study')}</button>
        <button type="button" class="kth-btn explore-btn" data-fk="open-bible" onClick={() => { setEnded(null); onOpenBible(); }}>{t('explore.section.openInBible')}</button>
      </div>
      <ol class="explore-steplist" aria-label={t('explore.section.listLabel')}>{flat.map(row)}</ol>
      {waitReview && !(ended && waitReview.kind === 'reviewNotDue') ? (
        <div class="explore-section__card explore-reviewline">
          <p>{waitingText(t, waitReview, ctx)}</p>
          {waitReview.kind === 'reviewReady' ? (
            <button type="button" class="kth-btn" onClick={() => nav.go(routeTo.sectionReview(badgeKey, sectionKey))}>{t('explore.section.startSectionReview')}</button>
          ) : null}
        </div>
      ) : null}
      {continueLabel === null && model.state === 'done' ? <p class="explore-section__note">{t('explore.section.allDone')}</p> : null}
      {lockedBy ? <p class="explore-section__note" role="status" data-fk="locked">{t('explore.badge.opensAfter', { section: ctx.sectionName(lockedBy.section) })}</p> : null}
      {/* The message on top has the same button. */}
      {continueLabel !== null && cont && !lockedBy && !endMain ? (
        <div class="explore-bar">
          <button type="button" class="kth-btn kth-btn--primary explore-bar__main" data-fk="continue" onClick={() => nav.go(routeTo.step(badgeKey, sectionKey, cont.key))}>{continueLabel}</button>
        </div>
      ) : null}
      {study ? (
        <StudySheet
          ctl={ctl} badgeKey={badgeKey} sectionKey={sectionKey} title={`${t('explore.study.title')}: ${title}`}
          onClose={() => setStudy(false)} onOpenBible={(ranges) => { setEnded(null); onOpenBible(ranges); }}
        />
      ) : null}
    </div>
  );
}
