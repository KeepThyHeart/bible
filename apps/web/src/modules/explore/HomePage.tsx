import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { ProgressBar } from '@bible/ui';
import { getLocalizedBookName } from '../../utils/bookNames';
import { Patch } from './Patch';
import { VersionPicker } from './VersionPicker';
import { difficultyWord, isStepped, routeForTarget, sizeText } from './HomeText';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { useController } from './useController';
import { waitingCtx, waitingText } from './waitingText';

export interface HomePageProps { ctl: Explore.ExploreController; nav: ExploreNav }

const NOTICE_MS = 8000;

export function HomePage({ ctl, nav }: HomePageProps) {
  const { t, i18n } = useTranslation();
  useController(ctl);
  const h1 = useRef<HTMLHeadingElement>(null);
  const [notice, setNotice] = useState<{ name: string; key: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { h1.current?.focus({ preventScroll: true }); return () => clearTimeout(timer.current); }, []);

  const model = ctl.homeModel();
  const { lists, byKey } = model;
  const workingCard = new Map(model.workingOn.map((c) => [c.badge, c]));
  const availableCard = new Map(model.available.map((c) => [c.badge, c]));
  const earnedCard = new Map(model.earned.map((c) => [c.badge, c]));
  const nameOf = (b: Explore.ExploreBadge) => Explore.badgeTitle(b, getLocalizedBookName);
  const levelWords = (level: number) => t(level >= 3 ? 'explore.home.levelBoth' : level === 2 ? 'explore.home.levelSilver' : 'explore.home.levelPatch');

  const clearNotice = () => { clearTimeout(timer.current); setNotice(null); };
  const stop = (b: Explore.ExploreBadge) => {
    void ctl.stop(b.def.key);
    clearTimeout(timer.current);
    setNotice({ name: nameOf(b), key: b.def.key });
    timer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };
  const open = (key: string) => nav.go(routeTo.badge(key));
  // Starting a badge lands on its page with the list of sections: nothing is played until a section is chosen.
  const workOn = (key: string) => { clearNotice(); void ctl.workOn(key); open(key); };

  const workingOn = lists.workingOn.map((d) => byKey.get(d.key)).filter((b): b is Explore.ExploreBadge => !!b);
  const earned = lists.earned.map((d) => byKey.get(d.key)).filter((b): b is Explore.ExploreBadge => !!b);
  const available = lists.available.map((d) => byKey.get(d.key)).filter((b): b is Explore.ExploreBadge => !!b);
  const workingKeys = new Set(workingOn.map((b) => b.def.key));

  const progressText = (done: number, total: number, inProgress: number) => (inProgress > 0
    ? t('explore.home.progressActive', { done, total, inProgress })
    : t('explore.home.progress', { done, total }));

  const usefulLine = (b: Explore.ExploreBadge, u: Explore.UsefulNow): string => {
    const bn = getLocalizedBookName;
    const secName = (key: string) => { const sec = b.def.sections.find((x) => x.key === key); return sec ? Explore.sectionTitle(b, sec, bn) : key; };
    switch (u.kind) {
      case 'continue': {
        const tg = u.target;
        if (tg.type === 'step') {
          const sec = b.def.sections.find((x) => x.key === tg.section);
          const n = [...(sec?.steps ?? [])].sort((x, y) => x.sortOrder - y.sortOrder).findIndex((x) => x.key === tg.step) + 1;
          return n > 0 ? t('explore.home.useful.continueStep', { section: secName(tg.section), n }) : secName(tg.section);
        }
        if (tg.type === 'section') return t('explore.home.useful.continueSection', { section: secName(tg.section) });
        if (tg.type === 'review') return t('explore.home.useful.sectionReview', { section: secName(tg.section) });
        return tg.level > 1 ? t('explore.home.useful.starStage') : t('explore.home.useful.stage', { stage: tg.stage });
      }
      case 'review': return t('explore.home.useful.review', { count: u.count, minutes: u.minutes });
      case 'wait': return waitingText(t, u.waiting, waitingCtx(ctl, b.def.key, i18n.language, bn));
      case 'start': return t('explore.home.useful.start');
      case 'done': return t('explore.home.useful.done');
    }
  };

  const steppedCard = (b: Explore.ExploreBadge, c: Explore.WorkingCard) => {
    const name = nameOf(b);
    const u = c.useful;
    const fresh = u.kind === 'start' || (c.percent === 0 && c.sectionsBegun === 0 && c.sectionsDone === 0);
    const go = () => {
      if (fresh) return open(b.def.key);
      if (u.kind === 'continue') return nav.go(routeForTarget(b.def.key, u.target));
      if (u.kind === 'review') return nav.go(routeTo.dueReviews());
      return open(b.def.key);
    };
    return (
      <li key={b.def.key} class="explore-work">
        <button type="button" class="explore-work__patch" tabIndex={-1} aria-hidden="true" onClick={() => open(b.def.key)}>
          <Patch badge={b} level={c.highestLevel} size={96} name={name} />
        </button>
        <div class="explore-work__body">
          <h3 class="explore-work__name">{name}</h3>
          {c.goingAgain ? <p class="explore-small explore-muted">{t('explore.home.goingAgain')}</p> : null}
          <p class="explore-muted">{c.sectionsBegun > 0
            ? t('explore.home.sectionsOfBegun', { done: c.sectionsDone, total: c.sectionsTotal, begun: c.sectionsBegun })
            : t('explore.home.sectionsOf', { done: c.sectionsDone, total: c.sectionsTotal })}</p>
          <ProgressBar value={c.percent} label={t('explore.home.progressLabel', { name })} />
          <p class="explore-small">{usefulLine(b, u)}</p>
          <div class="explore-row">
            <button type="button" class="kth-btn kth-btn--primary explore-btn" aria-label={t(fresh ? 'explore.home.startAria' : 'explore.home.continueAria', { name })} data-fk={`go:${b.def.key}`} onClick={go}>
              {t(fresh ? 'explore.home.start' : 'explore.home.continue')}
            </button>
            <button type="button" class="kth-btn explore-btn" aria-label={t('explore.home.stopAria', { name })} onClick={() => stop(b)}>{t('explore.home.stop')}</button>
          </div>
        </div>
      </li>
    );
  };

  const card = (b: Explore.ExploreBadge) => {
    const wc = workingCard.get(b.def.key);
    if (wc && isStepped(b.def)) return steppedCard(b, wc);
    const c = Explore.badgeCard(b.def, ctl.progress);
    const name = nameOf(b);
    const primary = ctl.action(b.def.key)?.primary ?? null;
    const section = primary?.section ? b.def.sections.find((s) => s.key === primary.section) : undefined;
    const next = primary?.type === 'review' ? t('explore.home.finalReview')
      : section ? Explore.sectionTitle(b, section, getLocalizedBookName) : '';
    const fresh = c.done === 0 && c.inProgress === 0;
    const go = () => {
      if (fresh || !primary) return open(b.def.key);
      if (primary.type === 'review' && primary.level) return nav.go(routeTo.review(b.def.key, primary.level));
      if (primary.section) return nav.go(routeTo.section(b.def.key, primary.section));
      return open(b.def.key);
    };
    return (
      <li key={b.def.key} class="explore-work">
        <button type="button" class="explore-work__patch" tabIndex={-1} aria-hidden="true" onClick={() => open(b.def.key)}>
          <Patch badge={b} level={c.highestLevel} size={96} name={name} />
        </button>
        <div class="explore-work__body">
          <h3 class="explore-work__name">{name}</h3>
          <p class="explore-muted">{progressText(c.done, c.total, c.inProgress)}</p>
          <ProgressBar value={c.total ? (c.done / c.total) * 100 : 0} label={t('explore.home.progressLabel', { name })} />
          {next ? <p class="explore-small">{t('explore.home.next', { title: next })}</p> : null}
          <div class="explore-row">
            <button type="button" class="kth-btn kth-btn--primary explore-btn" aria-label={t(fresh ? 'explore.home.startAria' : 'explore.home.continueAria', { name })} data-fk={`go:${b.def.key}`} onClick={go}>
              {t(fresh ? 'explore.home.start' : 'explore.home.continue')}
            </button>
            <button type="button" class="kth-btn explore-btn" aria-label={t('explore.home.stopAria', { name })} onClick={() => stop(b)}>{t('explore.home.stop')}</button>
          </div>
        </div>
      </li>
    );
  };

  const workButton = (b: Explore.ExploreBadge) => (
    <button type="button" class="kth-btn explore-btn" aria-label={t('explore.home.workOnAria', { name: nameOf(b) })} onClick={() => workOn(b.def.key)}>
      {t('explore.home.workOn')}
    </button>
  );

  const patchButton = (b: Explore.ExploreBadge, level: number, sub: string) => (
    <button type="button" class="explore-pt" data-fk={`b:${b.def.key}`} onClick={() => open(b.def.key)}>
      <Patch badge={b} level={level} size={120} name={nameOf(b)} />
      <b class="explore-pt__name">{nameOf(b)}</b>
      {sub ? <span class="explore-small explore-muted">{sub}</span> : null}
    </button>
  );

  return (
    <div class="explore-page">
      <div class="explore-top">
        <h1 class="explore-title" tabIndex={-1} ref={h1}>{t('explore.home.title')}</h1>
        <VersionPicker ctl={ctl} />
      </div>
      <p class="explore-small explore-muted explore-status" role="status" aria-live="polite">
        {notice ? (
          <>
            <span>{t('explore.home.stopped', { name: notice.name })}</span>{' '}
            <button type="button" class="kth-btn kth-btn--ghost explore-btn" onClick={() => { clearNotice(); void ctl.workOn(notice.key); }}>{t('explore.home.undo')}</button>
          </>
        ) : null}
      </p>

      {model.reviews ? (
        <div class="explore-reviews" role="group" aria-label={t('explore.home.reviewButton')}>
          <p>
            <b>{t('explore.home.reviewsReady', { count: model.reviews.count })}</b>
            <span class="explore-small explore-muted explore-reviews__min">{t('explore.home.reviewsMinutes', { minutes: model.reviews.minutes })}</span>
          </p>
          <button type="button" class="kth-btn kth-btn--primary explore-btn" aria-label={t('explore.home.reviewAria', { count: model.reviews.count })} data-fk="due" onClick={() => nav.go(routeTo.dueReviews())}>
            {t('explore.home.reviewButton')}
          </button>
        </div>
      ) : null}

      <section class="explore-sec-list" aria-labelledby="explore-h-working">
        <h2 id="explore-h-working" class="explore-h2">{t('explore.home.workingOn')}</h2>
        {workingOn.length > 0
          ? <ul class="explore-works">{workingOn.map(card)}</ul>
          : <p class="explore-muted">{t('explore.home.workingOnEmpty')}</p>}
      </section>

      <section class="explore-sec-list" aria-labelledby="explore-h-earned">
        <h2 id="explore-h-earned" class="explore-h2">{t('explore.home.earned')}</h2>
        {earned.length > 0 ? (
          <ul class="explore-felt">
            {earned.map((b) => {
              const level = Explore.awardedLevels(b.def.key, ctl.progress).reduce((m, l) => Math.max(m, l), 0);
              const left = Explore.nextLevel(b.def, ctl.progress) !== null && !workingKeys.has(b.def.key);
              const again = earnedCard.get(b.def.key)?.goingAgain;
              return <li key={b.def.key} class="explore-pc">{patchButton(b, level, levelWords(level))}{again ? <span class="explore-small explore-muted">{t('explore.home.goingAgain')}</span> : null}{left ? workButton(b) : null}</li>;
            })}
          </ul>
        ) : <p class="explore-muted">{t('explore.home.earnedEmpty')}</p>}
      </section>

      <section class="explore-sec-list" aria-labelledby="explore-h-available">
        <h2 id="explore-h-available" class="explore-h2">{t('explore.home.available')}</h2>
        {available.length > 0 ? (
          <>
            {available.some((b) => !isStepped(b.def)) ? (
              <ul class="explore-felt">
                {available.filter((b) => !isStepped(b.def)).map((b) => {
                  const c = Explore.badgeCard(b.def, ctl.progress);
                  const sub = c.done > 0 || c.inProgress > 0 ? progressText(c.done, c.total, c.inProgress) : '';
                  return <li key={b.def.key} class="explore-pc">{patchButton(b, 0, sub)}{workButton(b)}</li>;
                })}
              </ul>
            ) : null}
            {available.some((b) => isStepped(b.def)) ? (
              <ul class="explore-avails">
                {available.filter((b) => isStepped(b.def)).map((b) => {
                  const ac = availableCard.get(b.def.key);
                  const diff = difficultyWord(t, ac?.difficulty);
                  const name = nameOf(b);
                  const again = Explore.awardedLevels(b.def.key, ctl.progress).length > 0;
                  return (
                    <li key={b.def.key} class="explore-avail">
                      <button type="button" class="explore-avail__patch" data-fk={`b:${b.def.key}`} aria-label={name} onClick={() => open(b.def.key)}>
                        <Patch badge={b} level={0} size={96} name={name} />
                      </button>
                      <div class="explore-avail__body">
                        <h3 class="explore-work__name">{name}</h3>
                        {diff ? <p class="explore-small"><b>{diff}</b></p> : null}
                        {ac ? <p class="explore-small explore-muted">{sizeText(t, ac.size)}</p> : null}
                        {again ? <p class="explore-small explore-muted">{t('explore.home.goingAgain')}</p> : null}
                        {workButton(b)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </>
        ) : <p class="explore-muted">{t('explore.home.availableEmpty')}</p>}
      </section>
    </div>
  );
}
