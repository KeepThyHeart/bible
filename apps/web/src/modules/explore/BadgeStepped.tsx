import { useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { ProgressBar } from '@bible/ui';
import { getLocalizedBookName } from '../../utils/bookNames';
import { ClearDialog } from './ClearDialog';
import { Crumbs, PageTitle } from './Crumbs';
import { difficultyKey, routeForTarget } from './HomeText';
import { Mark } from './Marks';
import { choiceSentence, needsSentence } from './needsText';
import { Patch } from './Patch';
import { artUrl } from './artUrl';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { useController } from './useController';
import { useSignInOffer } from './signIn';
import { waitingCtx, waitingText, whenText } from './waitingText';

export interface BadgeSteppedProps { ctl: Explore.ExploreController; nav: ExploreNav; badgeKey: string }

const bn = getLocalizedBookName;

/** The Perfect mark: a small solid diamond and the word. Not a star. */
export function PerfectMark({ label }: { label: string }) {
  return (
    <span class="explore-perfect">
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M6 0.5 11.5 6 6 11.5 0.5 6Z" fill="currentColor" /></svg>
      <span>{label}</span>
    </span>
  );
}

/** Stands in for a star picture the module does not have. */
const StarShape = () => <svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true" focusable="false"><path d="M12 2l3 6.6 7.2.8-5.4 4.8 1.5 7.1L12 17.7l-6.3 3.6 1.5-7.1L1.8 9.4 9 8.6z" fill="currentColor" /></svg>;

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
  const wctx = waitingCtx(ctl, badgeKey, i18n.language, bn);
  const sectionName = (key: string) => wctx.sectionName(key);
  const levelName = (n: number) => Explore.levelTitle(b, n) ?? t(`explore.badge.level${n}`);
  const groupsSorted = [...def.groups].sort((x, y) => x.sortOrder - y.sortOrder || x.key.localeCompare(y.key));
  const groupName = (g: string) => Explore.groupTitle(b, g) ?? t('explore.badge.part', { n: groupsSorted.findIndex((x) => x.key === g) + 1 });
  const diff = difficultyKey(m.difficulty);
  const main = m.needs.find((n) => n.level === m.path.level) ?? m.needs[0];
  const doneKeys = new Set([...m.groups.flatMap((g) => g.sections), ...m.loose].filter((c) => c.state === 'done').map((c) => c.key));
  // What to choose from next. It only points: every section stays open to do.
  const next = main && !main.earned ? Explore.nextChoice(def, main, (k) => doneKeys.has(k)) : null;
  const counts = new Set(next?.counts ?? []);
  const shortOf = (g: string) => next?.groups.find((x) => x.key === g)?.more ?? 0;

  // Nothing played yet: the main button opens the first section's page (its steps and readings), never a step.
  const fresh = !m.clear.anything;
  const continueRoute = (c: Explore.ContinueTarget) => (fresh && c.type === 'step' ? routeTo.section(def.key, c.section) : routeForTarget(def.key, c));
  /** Stage numbers of a level in order: the number is a stored key, people see its place. */
  const stagesOf = (level: number): number[] => [...(def.levels.find((l) => l.level === level)?.stages ?? [])].map((x) => x.stage).sort((x, y) => x - y);
  const continueLabel = (c: Explore.ContinueTarget) => {
    if (fresh && (c.type === 'step' || c.type === 'section')) return t('explore.badge.startWith', { title: sectionName(c.section) });
    if (c.type === 'review') return t('explore.badge.continueReview', { title: sectionName(c.section) });
    if (c.type === 'stage') return c.level > 1 ? t('explore.badge.continueStar') : stagesOf(c.level).length === 1 ? t('explore.badge.stageReview') : t('explore.badge.continueStage', { stage: stagesOf(c.level).indexOf(c.stage) + 1 });
    return t('explore.badge.continue', { title: sectionName(c.section) });
  };

  const reviewState = (level: number): 'not' | 'ready' | 'done' => {
    const st = m.stages.filter((s) => s.level === level);
    if (st.length && st.every((s) => s.state === 'passed')) return 'done';
    return st.some((s) => s.state === 'open') ? 'ready' : 'not';
  };

  const lines = (n: Explore.LevelNeeds): string[] => {
    const out = n.groups.map((g) => t('explore.badge.line.group', { group: groupName(g.key), done: Math.min(g.done, g.min), min: g.min }));
    if (n.reviews.total > 0) out.push(t('explore.badge.line.reviews', { done: n.reviews.done, total: n.reviews.total }));
    if (n.review) out.push(t(n.level > 1 ? 'explore.badge.line.starReview' : 'explore.badge.line.review', { minutes: n.review.minutes, state: t(`explore.badge.reviewState.${reviewState(n.level)}`) }));
    return out;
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
    const locked = c.state === 'locked';
    const lockedBy = locked ? s.after.find((a) => a.locked) : undefined;
    const id = `explore-sec-${def.key}-${s.key}`;
    const counted = counts.has(c.key) && !locked;
    // While a section everybody needs is open, that one stands out; then those of one's own choice.
    const now = counted && (c.required || !next?.required.length);
    // Not needed for the award worked on now: it still counts later, so it is never marked as left out.
    const tag = c.required ? 'needed' : c.state === 'done' ? 'choice' : now ? 'now' : counted ? 'choice' : main && main.level < 3 && m.needs.some((n) => !n.earned && n !== main) ? 'later' : 'choice';
    const mark = c.state === 'done' ? 'done' : locked ? 'waiting' : c.state === 'inProgress' ? 'partly' : 'todo';
    return (
      <li key={c.key} class={`explore-sec explore-sec--${locked ? 'notStarted' : c.state}${now ? ' explore-sec--now' : ''}`} data-counts={counted ? 'now' : undefined}>
        <Mark state={mark} share={c.stepsTotal ? c.stepsDone / c.stepsTotal : 0} size={32} />
        <b class="explore-sec__title" id={`${id}-t`}>{title}</b>
        {real ? <span class="explore-small explore-muted">{Explore.sectionRef(s, bn)}</span> : null}
        <span class="explore-small explore-sec__state" id={`${id}-s`}>
          <span class={`explore-tag${c.required ? ' explore-tag--needed' : ''}${now ? ' explore-tag--now' : ''}`}>{t(tag === 'now' ? `explore.badge.tag.now.${main!.level}` : `explore.badge.tag.${tag}`)}</span>
          {c.stepped && c.state !== 'done' ? <>{' '}{t('explore.badge.stepsOf', { done: c.stepsDone, total: c.stepsTotal })}</> : null}
          {c.state === 'done' && c.best !== undefined ? <>{' '}{t('explore.badge.bestScore', { score: c.best })}</> : null}
          {c.perfect ? <>{' '}<PerfectMark label={t('explore.badge.perfect')} /></> : null}
        </span>
        {lockedBy ? <span class="explore-small explore-muted" id={`${id}-l`}>{t('explore.badge.opensAfter', { section: sectionName(lockedBy.section) })}</span> : null}
        {!locked && c.bestAfter.length > 0 ? <span class="explore-small explore-muted" id={`${id}-l`}>{t('explore.badge.bestAfter', { section: sectionName(c.bestAfter[0]!) })}</span> : null}
        {reviewLine(c, title)}
        <button
          type="button" class="explore-sec__go" data-fk={`s:${s.key}`}
          aria-labelledby={`${id}-t`} aria-describedby={`${id}-s${lockedBy || c.bestAfter.length ? ` ${id}-l` : ''}`}
          onClick={() => nav.go(routeTo.section(def.key, s.key))}
        />
      </li>
    );
  };

  const stageRow = (st: Explore.StageModel, only: boolean) => {
    const n = stagesOf(st.level).indexOf(st.stage) + 1;
    const words = t(`explore.badge.stageState.${st.state}`);
    const weakNames = st.weak.map((k) => sectionName(k));
    return (
      <li key={`${st.level}-${st.stage}`} class={`explore-stage explore-stage--${st.state}`}>
        <b>{only ? t(st.level > 1 ? 'explore.badge.starStagesTitle' : 'explore.badge.stageReview') : t('explore.badge.stagePart', { n })}</b>
        <span class="explore-small">{words} · {t('explore.badge.stageMinutes', { minutes: st.minutes })}</span>
        {st.state === 'waiting' && st.opens ? <span class="explore-small explore-muted">{t('explore.badge.stageOpens', { when: whenText(t, st.opens, wctx) })}</span> : null}
        {st.state === 'locked' && st.reason ? <span class="explore-small explore-muted">{waitingText(t, { kind: 'stageLocked', level: st.level, stage: st.stage, reason: st.reason }, wctx)}</span> : null}
        {weakNames.length > 0 ? (
          <>
            <span class="explore-small">{waitingText(t, { kind: 'stageNotPassed', level: st.level, stage: st.stage, weak: st.weak, ...(st.weakOpens ? { opens: st.weakOpens } : {}) }, wctx)}</span>
            <span><button type="button" class="kth-btn explore-btn" aria-label={t('explore.badge.practiseAria', { n })} onClick={() => nav.go(routeTo.stage(def.key, st.level, st.stage, true))}>{t('explore.badge.practiseNow')}</button></span>
          </>
        ) : null}
        {st.state === 'open' && weakNames.length === 0 ? (
          <span><button type="button" class="kth-btn explore-btn" aria-label={t('explore.badge.stageStartAria', { n })} onClick={() => nav.go(routeTo.stage(def.key, st.level, st.stage))}>{t('explore.badge.stageStart')}</button></span>
        ) : null}
      </li>
    );
  };

  // Sections begun come first in their group; the rest keep the order of the Bible.
  const begunFirst = (cs: Explore.SectionCard[]) => [...cs.filter((c) => c.state === 'inProgress'), ...cs.filter((c) => c.state !== 'inProgress')];
  const star = (n: Explore.LevelNeeds, size: number) => {
    const e = b.emblems.find((x) => x.level === n.level);
    return (
      <span class={`explore-award-pic${n.earned ? '' : ' explore-award-pic--gray'}`} style={{ inlineSize: `${size}px`, blockSize: `${size}px` }} aria-hidden="true">
        {n.level === 1
          ? <Patch badge={{ ...b, emblems: [] }} level={n.earned ? 1 : 0} size={size} name="" />
          : e ? <img src={artUrl(e.artKey, 160)} width={size} height={size} alt="" /> : <StarShape />}
      </span>
    );
  };
  // All three in one row under the name; the one worked on is outlined and told in full below.
  const awardTile = (n: Explore.LevelNeeds) => (
    <li key={n.level} class={`explore-award-tile${n.earned ? ' explore-award-tile--earned' : n === main ? ' explore-award-tile--now' : ''}`} data-level={n.level} aria-current={n === main && !n.earned ? 'step' : undefined}>
      {star(n, 40)}
      <span class="explore-award-tile__words">
        <b>{t(`explore.badge.level${n.level}`)}</b>
        {n.earned
          ? <span class="explore-small">{t('explore.badge.earned')}</span>
          : <span class="explore-small">{t('explore.badge.levelCount', { n: n.total, done: n.done })}</span>}
      </span>
      {/* The one worked on has its bar below. */}
      {n.earned || n === main ? null : <ProgressBar value={n.total ? (100 * n.done) / n.total : 0} label={t('explore.badge.levelProgress', { level: t(`explore.badge.level${n.level}`), done: n.done, total: n.total })} />}
    </li>
  );
  const groups = [...m.groups].sort((x, y) => x.sortOrder - y.sortOrder || x.key.localeCompare(y.key));
  const stageLevels = [...new Set(m.stages.map((s) => s.level))].sort((x, y) => x - y);
  const signedIn = signIn.signedIn;
  const mainLines = main ? lines(main) : [];

  return (
    <div class="explore-page">
      <Crumbs nav={nav} noHeading items={[{ label: t('explore.home.title'), route: routeTo.home() }, { label: name }]} />

      <div class="explore-hero">
        <div class="explore-hero__top">
          <Patch badge={b} level={top} size={112} art={720} eager name={name} class="explore-hero__patch" />
          <PageTitle text={name} />
        </div>
        {m.needs.length > 1 ? <ul class="explore-award-tiles" aria-label={t('explore.badge.awards')}>{m.needs.map(awardTile)}</ul> : null}
        <div class="explore-hero__body">
          {main && !main.earned ? (
            <section class="explore-need" aria-labelledby="explore-h-path">
              <h2 class="explore-h2" id="explore-h-path">{t(`explore.badge.pathTitle.${main.level}`)}</h2>
              {/* The whole rule; once something is done, what is left of it stands out instead. */}
              <p class={main.done === 0 ? 'explore-need__next' : 'explore-need__sentence'} {...(main.done === 0 ? { 'data-testid': 'next-choice' } : {})}>{needsSentence(t, def, main, groupName).trim()}</p>
              <p class="explore-need__done"><b>{t('explore.badge.doneOf', { done: main.done, total: main.total })}</b></p>
              <ProgressBar value={m.percent} label={t('explore.home.progressLabel', { name })} />
              {main.done > 0 ? <p class="explore-need__next" data-testid="next-choice">{(next && choiceSentence(t, def, next, groupName)) || t('explore.badge.choice.reviewsLeft')}</p> : null}
              {mainLines.length ? <ul class="explore-need__lines explore-small">{mainLines.map((l) => <li key={l}>{l}</li>)}</ul> : null}
            </section>
          ) : <p class="explore-ok">{t('explore.badge.allDone')}</p>}
          <div class="explore-row">
            {m.continue
              ? <button type="button" class="kth-btn kth-btn--primary explore-btn explore-btn--big" data-fk="act1" onClick={() => nav.go(continueRoute(m.continue!))}>{continueLabel(m.continue)}</button>
              : null}
          </div>
          {m.waiting ? <p role="status" aria-live="polite">{waitingText(t, m.waiting, wctx)}</p> : null}
          {signIn.available ? (
            m.earnedLevels.length > 0 && signIn.open
              ? <button type="button" class="kth-btn explore-btn" onClick={signIn.open}>{t('explore.badge.signInKeep')}</button>
              : <p class="explore-small explore-muted">{t('explore.badge.staysHere')}</p>
          ) : null}
        </div>
      </div>

      {groups.map((g) => (
        <section key={g.key} class={`explore-sec-list${shortOf(g.key) ? ' explore-sec-list--short' : ''}`} aria-labelledby={`explore-g-${g.key}`}>
          <div class="explore-gh">
            <h2 class="explore-h2" id={`explore-g-${g.key}`}>{groupName(g.key)}</h2>
            <span class="explore-small explore-muted">{t('explore.badge.groupCounts', { done: g.done, total: g.total })}</span>
            {shortOf(g.key) ? <span class="explore-tag explore-tag--now" data-testid="group-short">{t('explore.badge.groupShort', { n: shortOf(g.key) })}</span> : null}
          </div>
          <ul class="explore-secs">{begunFirst(g.sections).map(card)}</ul>
        </section>
      ))}
      {m.loose.length > 0 ? (
        <section class="explore-sec-list" aria-labelledby="explore-g-loose">
          <h2 class="explore-h2" id="explore-g-loose">{t('explore.badge.sections')}</h2>
          <ul class="explore-secs">{begunFirst(m.loose).map(card)}</ul>
        </section>
      ) : null}

      {stageLevels.map((lv) => {
        const list = m.stages.filter((s) => s.level === lv);
        return (
          <section key={lv} class="explore-sec-list" aria-labelledby={`explore-h-stages-${lv}`}>
            <h2 class="explore-h2" id={`explore-h-stages-${lv}`}>{t(lv > 1 ? 'explore.badge.starStagesTitle' : 'explore.badge.stagesTitle')}</h2>
            <ul class="explore-stages">{list.map((s) => stageRow(s, list.length === 1))}</ul>
          </section>
        );
      })}

      <div class="explore-sizes explore-small explore-muted">
        {diff ? <p>{t(`explore.badge.difficultyLong.${diff}`)}</p> : null}
        <p>{t('explore.home.size.patch', { hours: m.size.shown.hours, weeks: m.size.shown.weeks })}</p>
        {m.size.shown.silverHours !== undefined ? <p>{t('explore.home.size.silver', { hours: m.size.shown.silverHours })}</p> : null}
        <p>{t('explore.home.size.gold', { hours: m.size.shown.goldHours })}</p>
        {m.goingAgain ? <p>{t('explore.home.goingAgain')}</p> : null}
      </div>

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
