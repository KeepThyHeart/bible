import { useEffect, useRef } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { ProgressBar } from '@bible/ui';
import { getLocalizedBookName } from '../../utils/bookNames';
import { Patch } from './Patch';
import { VersionPicker } from './VersionPicker';
import { difficultyWord, routeForTarget, sizeText } from './HomeText';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { stepName, useListType } from './stepNames';
import { useController } from './useController';
import { waitingCtx, waitingText } from './waitingText';

export interface HomePageProps { ctl: Explore.ExploreController; nav: ExploreNav }

const bn = getLocalizedBookName;

/** The big button: where the last activity left off, and what comes next there. */
function ContinueButton({ ctl, nav, cont }: { ctl: Explore.ExploreController; nav: ExploreNav; cont: Explore.HomeContinue }) {
  const { t } = useTranslation();
  const b = ctl.badge(cont.badge)!;
  const target = cont.target;
  const sectionKey = target.type === 'stage' ? '' : target.section;
  const section = b.def.sections.find((s) => s.key === sectionKey);
  const listType = useListType(ctl, cont.badge, sectionKey);
  const badgeName = Explore.badgeTitle(b, bn);
  const sectionName = section ? Explore.sectionTitle(b, section, bn) : '';
  const stepDef = target.type === 'step' ? section?.steps?.find((s) => s.key === target.step) : undefined;
  const second = target.type === 'step'
    ? [stepDef && section ? stepName(t, b, section, stepDef, listType) : '', cont.place ? t('explore.step.of', { n: cont.place.done, total: cont.place.total }) : ''].filter(Boolean).join(' \u00b7 ')
    : target.type === 'review' ? t('explore.home.second.review')
      : target.type === 'stage' ? t(target.level > 1 ? 'explore.home.second.star' : 'explore.home.second.stage')
        : t('explore.home.second.section');
  return (
    <button type="button" class="explore-continue" data-fk="continue" onClick={() => nav.go(routeForTarget(cont.badge, target))}>
      <span class="explore-continue__main">{section ? t('explore.home.continueWith', { badge: badgeName, section: sectionName }) : t('explore.home.continueBadge', { badge: badgeName })}</span>
      {second ? <span class="explore-continue__second">{second}</span> : null}
    </button>
  );
}

export function HomePage({ ctl, nav }: HomePageProps) {
  const { t, i18n } = useTranslation();
  useController(ctl);
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h1.current?.focus({ preventScroll: true }); }, []);

  const model = ctl.homeModel();
  const nameOf = (b: Explore.ExploreBadge) => Explore.badgeTitle(b, bn);
  const levelWords = (level: number) => t(level >= 3 ? 'explore.home.levelBoth' : level === 2 ? 'explore.home.levelSilver' : 'explore.home.levelPatch');
  const levelName = (b: Explore.ExploreBadge, n: number) => Explore.levelTitle(b, n) ?? t(`explore.badge.level${n}`);

  const tile = (tl: Explore.BadgeTile) => {
    const b = model.byKey.get(tl.badge);
    if (!b) return null;
    const name = nameOf(b);
    const needs = tl.needs;
    const begun = !!needs && needs.done > 0;
    const diff = difficultyWord(t, tl.difficulty);
    return (
      <li key={tl.badge} class="explore-tilecell">
        <button type="button" class={`explore-tile explore-tile--${tl.state}`} data-fk={`b:${tl.badge}`} onClick={() => nav.go(routeTo.badge(tl.badge))}>
          <Patch badge={b} level={tl.state === 'earned' ? tl.level : 0} size={88} name={name} />
          <span class="explore-tile__body">
            <b class="explore-tile__name">{name}</b>
            {tl.state === 'inProgress' && needs ? (
              <>
                <ProgressBar value={tl.percent} label={t('explore.home.progressLabel', { name })} />
                <span class="explore-small">{t('explore.home.sectionsOf', { done: needs.done, total: needs.total })}</span>
              </>
            ) : null}
            {tl.state === 'earned' ? (
              <>
                <span class="explore-small">{levelWords(tl.level)}</span>
                {begun && needs ? (
                  <>
                    <ProgressBar value={tl.percent} label={t('explore.home.progressLabel', { name })} />
                    <span class="explore-small explore-muted">{t('explore.home.nextLevel', { level: levelName(b, needs.level), done: needs.done, total: needs.total })}</span>
                  </>
                ) : null}
              </>
            ) : null}
            {tl.state === 'notStarted' ? (
              <>
                {diff ? <span class="explore-small"><b>{diff}</b></span> : null}
                <span class="explore-small explore-muted">{sizeText(t, tl.size)}</span>
              </>
            ) : null}
            {tl.goingAgain ? <span class="explore-small explore-muted">{t('explore.home.goingAgain')}</span> : null}
          </span>
        </button>
      </li>
    );
  };

  const section = (state: Explore.BadgeState, heading: string) => {
    const list = model.tiles.filter((x) => x.state === state);
    if (!list.length) return null;
    return (
      <section class="explore-sec-list" aria-labelledby={`explore-h-${state}`}>
        <h2 id={`explore-h-${state}`} class="explore-h2">{heading}</h2>
        <ul class="explore-tiles">{list.map(tile)}</ul>
      </section>
    );
  };

  return (
    <div class="explore-page">
      <div class="explore-top">
        <h1 class="explore-title" tabIndex={-1} ref={h1}>{t('explore.home.title')}</h1>
        <VersionPicker ctl={ctl} />
      </div>

      {model.continue ? <ContinueButton ctl={ctl} nav={nav} cont={model.continue} /> : null}
      {!model.continue && model.waiting ? (
        <p class="explore-waiting" role="status">{waitingText(t, model.waiting.waiting, waitingCtx(ctl, model.waiting.badge, i18n.language, bn))}</p>
      ) : null}

      {model.reviews ? (
        <div class="explore-reviews" role="group" aria-label={t('explore.home.reviewButton')}>
          <b>{t('explore.home.reviewsReady', { count: model.reviews.count })}</b>
          <button type="button" class="kth-btn explore-btn" aria-label={t('explore.home.reviewAria', { count: model.reviews.count })} data-fk="due" onClick={() => nav.go(routeTo.dueReviews())}>
            {t('explore.home.reviewButton')}
          </button>
        </div>
      ) : null}

      {section('inProgress', t('explore.home.inProgress'))}
      {section('earned', t('explore.home.earned'))}
      {section('notStarted', t('explore.home.notStarted'))}
    </div>
  );
}
