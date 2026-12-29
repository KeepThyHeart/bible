import { useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { ClearDialog } from './ClearDialog';
import { Crumbs } from './Crumbs';
import { difficultyKey, routeForTarget } from './HomeText';
import { Patch } from './Patch';
import { VersionPicker } from './VersionPicker';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { useController } from './useController';
import { useSignInOffer } from './signIn';
import { waitingCtx, waitingText, whenText } from './waitingText';

export interface BadgeSteppedProps { ctl: Explore.ExploreController; nav: ExploreNav; badgeKey: string }

const bn = getLocalizedBookName;

/** Marks that differ by shape, with the words next to them for screen readers. */
function Mark({ kind }: { kind: 'done' | 'partial' | 'todo' }) {
  return (
    <svg class={`explore-sec__icon explore-sec__icon--${kind === 'partial' ? 'inProgress' : kind === 'done' ? 'done' : 'notStarted'}`} viewBox="0 0 34 34" width="30" height="30" aria-hidden="true" focusable="false">
      {kind === 'done' ? (
        <>
          <circle cx="17" cy="17" r="16" fill="currentColor" />
          <path d="M9.5 17.5l5 5 10-11" fill="none" stroke="var(--kth-surface)" stroke-width="3.6" />
        </>
      ) : kind === 'partial' ? (
        <>
          <circle cx="17" cy="17" r="14.5" fill="none" stroke="currentColor" stroke-width="3" />
          <path d="M17 17V7a10 10 0 0 1 0 20Z" fill="currentColor" />
        </>
      ) : <circle cx="17" cy="17" r="14.5" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="4 3" />}
    </svg>
  );
}

/** The Perfect mark: a small solid diamond and the word. Not a star. */
export function PerfectMark({ label }: { label: string }) {
  return (
    <span class="explore-perfect">
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M6 0.5 11.5 6 6 11.5 0.5 6Z" fill="currentColor" /></svg>
      <span>{label}</span>
    </span>
  );
}

export function BadgeSteppedPage({ ctl, nav, badgeKey }: BadgeSteppedProps) {
  const { t, i18n } = useTranslation();
  useController(ctl);
  const signIn = useSignInOffer();
  const [clearing, setClearing] = useState(false);
  const b = ctl.badge(badgeKey);
  const m = ctl.badgeModel(badgeKey);
  if (!b || !m) {
    return (
      <div class="explore-page">
        <p>{t('explore.notFound.badge')}</p>
        <button type="button" class="kth-btn explore-btn" onClick={() => nav.go(routeTo.home())}>{t('explore.notFound.home')}</button>
      </div>
    );
  }
  const def = b.def;
  const name = Explore.badgeTitle(b, bn);
  const top = m.earnedLevels.reduce((x, l) => Math.max(x, l), 0);
  const levelsLeft = Explore.nextLevel(def, ctl.progress) !== null;
  const wctx = waitingCtx(ctl, badgeKey, i18n.language, bn);
  const sectionName = (key: string) => wctx.sectionName(key);
  const levelName = (n: number) => Explore.levelTitle(b, n) ?? t(`explore.badge.level${n}`);
  const groupsSorted = [...def.groups].sort((x, y) => x.sortOrder - y.sortOrder || x.key.localeCompare(y.key));
  const groupName = (g: string) => Explore.groupTitle(b, g) ?? t('explore.badge.part', { n: groupsSorted.findIndex((x) => x.key === g) + 1 });
  const diff = difficultyKey(m.difficulty);

  const levelNeeds = (l: Explore.LevelDef) => {
    const parts = [t('explore.badge.levelNeeds', { count: l.electives })];
    const mins = groupsSorted.map((g) => ({ g, min: g.minimum[l.level] ?? 0 })).filter((x) => x.min > 0);
    if (mins.length > 1 && mins.every((x) => x.min === mins[0]!.min)) parts.push(t('explore.badge.levelEachGroup', { min: mins[0]!.min }));
    else for (const x of mins) parts.push(t('explore.badge.levelGroup', { min: x.min, group: groupName(x.g.key) }));
    return parts.join(', ');
  };

  // Nothing played yet: the main button opens the first section's page (its steps and readings), never a step.
  const fresh = !m.clear.anything;
  const continueRoute = (c: Explore.ContinueTarget) => (fresh && c.type === 'step' ? routeTo.section(def.key, c.section) : routeForTarget(def.key, c));
  const continueLabel = (c: Explore.ContinueTarget) => {
    if (fresh && (c.type === 'step' || c.type === 'section')) return t('explore.badge.startWith', { title: sectionName(c.section) });
    if (c.type === 'review') return t('explore.badge.continueReview', { title: sectionName(c.section) });
    if (c.type === 'stage') return c.level > 1 ? t('explore.badge.continueStar') : t('explore.badge.continueStage', { stage: c.stage });
    return t('explore.badge.continue', { title: sectionName(c.section) });
  };

  const markWord = (k: 'done' | 'partial' | 'todo') => t(k === 'done' ? 'explore.badge.markDone' : k === 'partial' ? 'explore.badge.markPartial' : 'explore.badge.markTodo');
  const pathLine = (it: Explore.PathItem): string => {
    switch (it.kind) {
      case 'overview': return t('explore.badge.pathOverview');
      case 'sections': return t('explore.badge.pathSections', { done: it.done, total: it.total });
      case 'sectionReviews': return t('explore.badge.pathReviews', { done: it.done, total: it.total });
      case 'stages': {
        if (m.path.level > 1 && it.parts === 1) return t('explore.badge.pathStarStage', { minutes: it.minutes });
        return it.passed > 0 && it.passed < it.parts
          ? t('explore.badge.pathStagesPassed', { passed: it.passed, parts: it.parts, minutes: it.minutes })
          : t('explore.badge.pathStages', { parts: it.parts, minutes: it.minutes });
      }
    }
  };

  const reviewLine = (c: Explore.SectionCard, title: string) => {
    if (c.review.kind === 'next') return <span class="explore-small explore-muted">{t('explore.badge.reviewNext', { when: whenText(t, c.review.opens, wctx) })}</span>;
    if (c.review.kind === 'ready') {
      const sec = c.key;
      return (
        <span class="explore-sec__review">
          <span class="explore-small">{t('explore.badge.reviewReadyLine', { minutes: c.review.minutes })}</span>
          <button type="button" class="kth-btn explore-btn explore-sec__review-btn" aria-label={t('explore.badge.reviewButtonAria', { title })} data-fk={`rv:${sec}`} onClick={() => nav.go(routeTo.sectionReview(def.key, sec))}>
            {t('explore.badge.reviewButton')}
          </button>
        </span>
      );
    }
    return null;
  };

  const card = (c: Explore.SectionCard) => {
    const s = def.sections.find((x) => x.key === c.key)!;
    const title = Explore.sectionTitle(b, s, bn);
    const real = !!b.strings.sections[s.key]?.title;
    const summary = Explore.sectionSummary(b, s);
    const locked = c.state === 'locked';
    const lockedBy = locked ? s.after.find((a) => a.locked) : undefined;
    const id = `explore-sec-${def.key}-${s.key}`;
    const kind: 'done' | 'partial' | 'todo' = c.state === 'done' ? 'done' : c.state === 'inProgress' ? 'partial' : 'todo';
    const stateWord = t(`explore.badge.stateSr.${c.state}`);
    return (
      <li key={c.key} class={`explore-sec explore-sec--${locked ? 'notStarted' : c.state}${locked ? ' explore-sec--disabled' : ''}`}>
        <Mark kind={kind} />
        <b class="explore-sec__title" id={`${id}-t`}>{title}</b>
        {real ? <span class="explore-small explore-muted">{Explore.sectionRef(s, bn)}</span> : null}
        {summary ? <span class="explore-small">{summary}</span> : null}
        <span class="explore-small explore-sec__state" id={`${id}-s`}>
          <span class="explore-sr">{stateWord}. </span>
          {c.state !== 'done' && c.stepped ? t('explore.badge.stepsOf', { done: c.stepsDone, total: c.stepsTotal, minutes: c.minutes }) : null}
          {c.state === 'done' && c.best !== undefined ? t('explore.badge.bestScore', { score: c.best }) : null}
          {c.state !== 'done' && !c.stepped ? stateWord : null}
          {c.perfect ? <>{' '}<PerfectMark label={t('explore.badge.perfect')} /></> : null}
        </span>
        {c.newStepsReady ? <span class="explore-small">{t('explore.badge.newSteps')}</span> : null}
        {lockedBy ? <span class="explore-small explore-muted" id={`${id}-l`}>{t('explore.badge.opensAfter', { section: sectionName(lockedBy.section) })}</span> : null}
        {!locked && c.bestAfter.length > 0 ? <span class="explore-small explore-muted" id={`${id}-l`}>{t('explore.badge.bestAfter', { section: sectionName(c.bestAfter[0]!) })}</span> : null}
        {reviewLine(c, title)}
        <button
          type="button" class="explore-sec__go" data-fk={`s:${s.key}`}
          aria-labelledby={`${id}-t`} aria-describedby={`${id}-s${lockedBy || c.bestAfter.length ? ` ${id}-l` : ''}`}
          onClick={() => nav.go(routeTo.section(def.key, s.key))}
        />
        <button type="button" class="explore-sec__info" data-fk={`i:${s.key}`} aria-label={t('explore.badge.aboutAria', { title })} onClick={() => nav.go(routeTo.aboutOnBadge(def.key, s.key))}>
          <span aria-hidden="true">i</span>
        </button>
      </li>
    );
  };

  const stageRow = (st: Explore.StageModel) => {
    const words = t(`explore.badge.stageState.${st.state}`);
    const weakNames = st.weak.map((k) => sectionName(k));
    return (
      <li key={`${st.level}-${st.stage}`} class={`explore-stage explore-stage--${st.state}`}>
        <b>{st.level > 1 ? t('explore.badge.starStagesTitle') : t('explore.badge.stagePart', { n: st.stage })}</b>
        <span class="explore-small">{words} · {t('explore.badge.stageMinutes', { minutes: st.minutes })}</span>
        {st.state === 'waiting' && st.opens ? <span class="explore-small explore-muted">{t('explore.badge.stageOpens', { when: whenText(t, st.opens, wctx) })}</span> : null}
        {st.state === 'locked' && st.reason ? <span class="explore-small explore-muted">{waitingText(t, { kind: 'stageLocked', level: st.level, stage: st.stage, reason: st.reason }, wctx)}</span> : null}
        {weakNames.length > 0 ? (
          <>
            <span class="explore-small">{waitingText(t, { kind: 'stageNotPassed', level: st.level, stage: st.stage, weak: st.weak, ...(st.weakOpens ? { opens: st.weakOpens } : {}) }, wctx)}</span>
            <span><button type="button" class="kth-btn explore-btn" aria-label={t('explore.badge.practiseAria', { n: st.stage })} onClick={() => nav.go(routeTo.stage(def.key, st.level, st.stage, true))}>{t('explore.badge.practiseNow')}</button></span>
          </>
        ) : null}
        {st.state === 'open' && weakNames.length === 0 ? (
          <span><button type="button" class="kth-btn explore-btn" aria-label={t('explore.badge.stageStartAria', { n: st.stage })} onClick={() => nav.go(routeTo.stage(def.key, st.level, st.stage))}>{t('explore.badge.stageStart')}</button></span>
        ) : null}
      </li>
    );
  };

  const groups = [...m.groups].sort((x, y) => x.sortOrder - y.sortOrder || x.key.localeCompare(y.key));
  const stageLevels = [...new Set(m.stages.map((s) => s.level))].sort((x, y) => x - y);
  const signedIn = signIn.signedIn;

  return (
    <div class="explore-page">
      <div class="explore-top">
        <Crumbs nav={nav} items={[{ label: t('explore.home.title'), route: routeTo.home() }, { label: name }]} />
        <VersionPicker ctl={ctl} />
      </div>

      <div class="explore-hero">
        <Patch badge={b} level={top} size={240} art={720} eager name={name} class="explore-hero__patch" />
        <div class="explore-hero__body">
          <div class="explore-sizes">
            {diff ? <p>{t(`explore.badge.difficultyLong.${diff}`)}</p> : null}
            <p>{t('explore.home.size.patch', { hours: m.size.shown.hours, weeks: m.size.shown.weeks })}</p>
            {m.size.shown.silverHours !== undefined ? <p>{t('explore.home.size.silver', { hours: m.size.shown.silverHours })}</p> : null}
            <p>{t('explore.home.size.gold', { hours: m.size.shown.goldHours })}</p>
            {m.goingAgain ? <p class="explore-muted">{t('explore.home.goingAgain')}</p> : null}
          </div>
          <ul class="explore-levels">
            {[...def.levels].sort((x, y) => x.level - y.level).map((l) => {
              const got = m.earnedLevels.includes(l.level);
              return (
                <li key={l.level} class={got ? 'explore-levels__got' : ''}>
                  <span class="explore-levels__mark" aria-hidden="true">{got ? '\u2713' : '\u25CB'}</span>
                  <span>
                    <b>{levelName(l.level)}</b>
                    <span class="explore-sr">{t(got ? 'explore.badge.earnedSr' : 'explore.badge.notEarnedSr')}</span>
                    {': '}{levelNeeds(l)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <section class="explore-sec-list" aria-labelledby="explore-h-path">
        <h2 class="explore-h2" id="explore-h-path">{t(`explore.badge.pathTitle.${m.path.level}`)}</h2>
        <ul class="explore-pathlist">
          {m.path.items.map((it) => (
            <li key={it.kind} class={`explore-pathlist__${it.state}`}>
              <span class="explore-pathlist__mark" aria-hidden="true">{it.state === 'done' ? '\u2713' : it.state === 'partial' ? '\u25D0' : '\u25CB'}</span>
              <span>{pathLine(it)}<span class="explore-sr">{`. ${markWord(it.state)}`}</span></span>
            </li>
          ))}
        </ul>
        <div class="explore-row">
          {m.continue
            ? <button type="button" class="kth-btn kth-btn--primary explore-btn" data-fk="act1" onClick={() => nav.go(continueRoute(m.continue!))}>{continueLabel(m.continue)}</button>
            : !m.waiting ? <p class="explore-ok">{t('explore.badge.allDone')}</p> : null}
        </div>
        {m.waiting ? <p role="status" aria-live="polite">{waitingText(t, m.waiting, wctx)}</p> : null}
        {levelsLeft ? (
          <div class="explore-row">
            {m.working ? (
              <>
                <span class="explore-ok"><span aria-hidden="true">{'\u2713 '}</span>{t('explore.badge.workingOnThis')}</span>
                <button type="button" class="kth-btn explore-btn" onClick={() => void ctl.stop(def.key)}>{t('explore.home.stop')}</button>
              </>
            ) : <button type="button" class="kth-btn explore-btn" onClick={() => void ctl.workOn(def.key)}>{t('explore.home.workOn')}</button>}
          </div>
        ) : null}
        {signIn.available ? (
          m.earnedLevels.length > 0 && signIn.open
            ? <button type="button" class="kth-btn explore-btn" onClick={signIn.open}>{t('explore.badge.signInKeep')}</button>
            : <p class="explore-small explore-muted">{t('explore.badge.staysHere')}</p>
        ) : null}
      </section>

      {stageLevels.map((lv) => (
        <section key={lv} class="explore-sec-list" aria-labelledby={`explore-h-stages-${lv}`}>
          <h2 class="explore-h2" id={`explore-h-stages-${lv}`}>{t(lv > 1 ? 'explore.badge.starStagesTitle' : 'explore.badge.stagesTitle')}</h2>
          <ul class="explore-stages">{m.stages.filter((s) => s.level === lv).map(stageRow)}</ul>
        </section>
      ))}

      {groups.map((g) => (
        <section key={g.key} class="explore-sec-list" aria-labelledby={`explore-g-${g.key}`}>
          <div class="explore-gh">
            <h2 class="explore-h2" id={`explore-g-${g.key}`}>{groupName(g.key)}</h2>
            <span class="explore-small explore-muted">{t('explore.badge.groupCounts', { done: g.done, total: g.total })}</span>
          </div>
          <ul class="explore-secs">{g.sections.map(card)}</ul>
        </section>
      ))}
      {m.loose.length > 0 ? (
        <section class="explore-sec-list" aria-labelledby="explore-g-loose">
          <h2 class="explore-h2" id="explore-g-loose">{t('explore.badge.sections')}</h2>
          <ul class="explore-secs">{m.loose.map(card)}</ul>
        </section>
      ) : null}

      <p class="explore-small" data-fk="perfect-count">{t('explore.badge.perfectCount', { perfect: m.perfect.perfect, total: m.perfect.total })}</p>

      {m.clear.anything ? (
        <div class="explore-clear-row">
          <button type="button" class="explore-linkbtn" data-fk="clear" onClick={() => setClearing(true)}>{t('explore.badge.clearOpen')}</button>
        </div>
      ) : null}
      <ClearDialog
        open={clearing} name={name} summary={m.clear} signedIn={signedIn}
        onClear={(o) => ctl.clearBadge(def.key, o)}
        onClose={() => setClearing(false)}
      />
    </div>
  );
}
