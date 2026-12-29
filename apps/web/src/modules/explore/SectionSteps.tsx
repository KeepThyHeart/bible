import { useEffect, useMemo, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { stepTitleKey } from './questionPrompts';
import { Crumbs } from './Crumbs';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { PerfectMark, StepStateMark } from './StepMarks';
import { StepSheet } from './StepSheet';
import { StepReadingLine } from './StepReading';
import { useController } from './useController';
import { VersionPicker } from './VersionPicker';
import { waitingCtx, waitingText } from './waitingText';

export interface SectionStepsProps {
  ctl: Explore.ExploreController;
  nav: ExploreNav;
  badgeKey: string;
  sectionKey: string;
  /** Open the suggested reading in the Bible. */
  onOpenBible: () => void;
}

/**
 * A section with steps (design section 7): the steps under their five stage headings, each with its mark and
 * best score, the Continue button at the bottom, the review line when due. Skipped steps (this language or Bible
 * version cannot make them) stay in the list, muted, as "Not available in this language yet".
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
  const [sheet, setSheet] = useState<string | null>(null);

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
  // A written title first (the know steps); the later steps of the app-made model are named by the app's own strings.
  const stepTitle = (key: string, n: number): string => {
    const written = badge.strings.steps?.[`${sectionKey}/${key}`]?.title;
    if (written) return written;
    const k = model?.stages.flatMap((g) => g.steps).find((x) => x.key === key)?.titleKey;
    return k ? t(stepTitleKey(k)) : t('explore.section.stepFallback', { n });
  };

  const head = (
    <div class="explore-top">
      <Crumbs items={crumbs} nav={nav} />
      <VersionPicker ctl={ctl} />
    </div>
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
  const allPlayed = playable.length > 0 && playable.every((s) => s.best !== undefined);
  const cont = model.continue ? flat.find((s) => s.key === model.continue!.step) : undefined;
  const resume = model.resume && model.continue?.resume && model.resume.step === model.continue.step ? model.resume : null;
  const waitReview = model.waiting && (model.waiting.kind === 'reviewNotDue' || model.waiting.kind === 'reviewReady') ? model.waiting : null;
  const sheetItem = sheet ? flat.find((s) => s.key === sheet) : undefined;

  // A section that opens after another can still be looked through; its steps wait, and the page says why.
  const sum = Explore.summarize(badge.def, ctl.progress);
  const lockedBy = Explore.isLocked(badge.def, section, sum) ? section.after.find((a) => a.locked && sum.sections.get(a.section)?.state !== 'done') : undefined;
  const stepDef = (key: string) => section.steps?.find((x) => x.key === key);

  const open = (s: Explore.StepItem) => {
    if (s.state === 'done') setSheet(s.key); else nav.go(routeTo.step(badgeKey, sectionKey, s.key));
  };

  const row = (s: Explore.StepItem) => {
    const name = stepTitle(s.key, numberOf(s.key));
    const meta = (
      <span class="explore-steprow__meta">
        {s.state === 'inProgress' && s.resume ? <span class="explore-steprow__part" data-part={`${s.resume.position}/${s.resume.total}`}>{t('explore.section.partDone', { n: s.resume.position, total: s.resume.total })}</span> : null}
        {s.best !== undefined ? <span class="explore-steprow__best">{t('explore.section.bestScore', { score: s.best })}</span> : null}
        {s.perfect ? <PerfectMark /> : null}
      </span>
    );
    const note = s.state === 'skipped' ? t('explore.section.stepMark.skipped')
      : s.state === 'afterOthers' ? t('explore.section.checkAfterOthers')
        : s.state === 'held' && model.waiting?.kind === 'thirdSection' ? waitingText(t, model.waiting, ctx) : null;
    const inner = (
      <>
        <StepStateMark state={s.state} />
        <span class="explore-steprow__title">{name}</span>
        {stepDef(s.key) ? <StepReadingLine section={section} step={stepDef(s.key)!} /> : null}
        {meta}
        {note ? <span class="explore-steprow__note">{note}</span> : null}
      </>
    );
    const idle = !!lockedBy || s.state === 'skipped' || s.state === 'afterOthers' || s.state === 'held';
    return (
      <li key={s.key} class={`explore-steprow explore-steprow--${s.state}`}>
        {idle
          ? <div class="explore-steprow__body">{inner}</div>
          : <button type="button" class="explore-steprow__body explore-steprow__btn" data-step={s.key} onClick={() => open(s)}>{inner}</button>}
      </li>
    );
  };

  const sizeLine = t('explore.section.sizeLine', { minutes: model.minutes, count: model.stepsTotal });
  const continueLabel = cont
    ? resume ? t('explore.section.resumeOffer', { step: numberOf(cont.key), position: Math.min(resume.total, resume.position + 1), total: resume.total })
      : t('explore.section.continueStep', { title: stepTitle(cont.key, numberOf(cont.key)) })
    : null;

  return (
    <div class="explore-section explore-section--steps">
      {head}
      <div class="explore-advice">
        <span class="explore-advice__text"><b>{t('explore.section.suggestedReading')}</b> {Explore.readingRef(section, bookName)}</span>
        <button type="button" class="kth-btn" onClick={onOpenBible}>{t('explore.section.openInBible')}</button>
      </div>
      <div class="explore-section__row explore-section__sizeline">
        <span>{sizeLine}</span>
        <button type="button" class="kth-btn" data-fk="about" onClick={() => nav.go(routeTo.aboutOnSection(badgeKey, sectionKey))}>{t('explore.section.about')}</button>
      </div>
      {allPlayed && model.best !== undefined ? (
        <p class="explore-section__score">{t('explore.section.sectionBest', { score: model.best })} {model.perfect ? <PerfectMark /> : null}</p>
      ) : flat.some((s) => s.best !== undefined) ? (
        <p class="explore-section__note">{t('explore.section.bestSoFar')}</p>
      ) : null}
      {model.newStepsReady ? (
        <div class="explore-section__card" role="status">
          <b>{t('explore.section.newSteps')}</b>
          <p class="explore-section__note">{t('explore.section.newStepsNote')}</p>
        </div>
      ) : null}
      {model.stages.map((g) => (
        <section key={g.stage} class="explore-stage" aria-labelledby={`explore-stage-${g.stage}`}>
          <h2 class="explore-stage__title" id={`explore-stage-${g.stage}`}>{t(`explore.section.stage.${g.stage}`)}</h2>
          <ul class="explore-steplist">{g.steps.map(row)}</ul>
        </section>
      ))}
      {waitReview ? (
        <div class="explore-section__card explore-reviewline">
          <p>{waitingText(t, waitReview, ctx)}</p>
          {waitReview.kind === 'reviewReady' ? (
            <button type="button" class="kth-btn" onClick={() => nav.go(routeTo.sectionReview(badgeKey, sectionKey))}>{t('explore.section.startSectionReview')}</button>
          ) : null}
        </div>
      ) : null}
      {continueLabel === null && model.state === 'done' ? <p class="explore-section__note">{t('explore.section.allDone')}</p> : null}
      {lockedBy ? <p class="explore-section__note" role="status" data-fk="locked">{t('explore.badge.opensAfter', { section: ctx.sectionName(lockedBy.section) })}</p> : null}
      {continueLabel !== null && cont && !lockedBy ? (
        <div class="explore-bar">
          <button type="button" class="kth-btn kth-btn--primary explore-bar__main" data-fk="continue" onClick={() => nav.go(routeTo.step(badgeKey, sectionKey, cont.key))}>{continueLabel}</button>
        </div>
      ) : null}
      {sheetItem ? (
        <StepSheet
          title={stepTitle(sheetItem.key, numberOf(sheetItem.key))}
          {...(sheetItem.best !== undefined ? { best: sheetItem.best } : {})} perfect={sheetItem.perfect}
          onClose={() => setSheet(null)}
          onPlayAgain={() => { setSheet(null); nav.go(routeTo.step(badgeKey, sectionKey, sheetItem.key, 'replay')); }}
        />
      ) : null}
    </div>
  );
}
