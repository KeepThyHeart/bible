import { useEffect, useRef } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { Patch } from './Patch';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { useSignInOffer } from './signIn';

export interface AwardScreenProps {
  ctl: Explore.ExploreController;
  nav: ExploreNav;
  badgeKey: string;
  /** The level just earned (1 patch, 2 silver star, 3 gold star). */
  level: number;
  /** The review's mark, for the score line. */
  score?: number;
  questions?: number;
  /** Badge review parts that were passed for this award (a stage award), for the plain facts line. */
  parts?: number;
  /** The badge is being gone through again: say so. */
  goingAgain?: boolean;
}

/** After a passed final review: the big patch with the new level, what to do next, and the sign-in offer. */
export function AwardScreen({ ctl, nav, badgeKey, level, score, questions, parts, goingAgain }: AwardScreenProps) {
  const { t } = useTranslation();
  const offer = useSignInOffer();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const badge = ctl.badge(badgeKey);
  if (!badge) return null;
  const name = Explore.badgeTitle(badge, getLocalizedBookName);
  const levelsLeft = Explore.nextLevel(badge.def, ctl.progress) !== null;
  const lv = Math.min(3, Math.max(1, level));
  const keepWorking = async () => {
    try { await ctl.workOn(badgeKey); } catch { /* the badge page still opens */ }
    nav.replace(routeTo.badge(badgeKey));
  };
  return (
    <div class="explore-award">
      <Patch badge={badge} level={lv} size={240} art={720} eager name={name} class="explore-award__patch" />
      <div class="explore-award__text">
        <h2 class="explore-award__title" tabIndex={-1} ref={heading}>{t(`explore.award.earned${lv}`)}</h2>
        <p class="explore-award__badge">{name}</p>
        {score !== undefined && questions !== undefined && <p>{t('explore.award.score', { score, questions })}</p>}
        {(parts !== undefined && parts > 0) || goingAgain ? (
          <ul class="explore-award__facts">
            {parts !== undefined && parts > 0 && <li>{t('explore.award.parts', { count: parts })}</li>}
            {goingAgain && <li>{t('explore.award.goingAgain')}</li>}
          </ul>
        ) : null}
        <div class="explore-section__row">
          {levelsLeft && <button type="button" class="kth-btn kth-btn--primary" onClick={() => { void keepWorking(); }}>{t('explore.award.keepWorking', { badge: name })}</button>}
          <button type="button" class={`kth-btn${levelsLeft ? '' : ' kth-btn--primary'}`} onClick={() => nav.go(routeTo.home())}>{t('explore.award.seeBadges')}</button>
        </div>
        {offer.available && offer.open && (
          <p class="explore-award__signin">
            <button type="button" class="kth-btn" onClick={() => offer.open?.()}>{t('explore.award.signIn')}</button>
          </p>
        )}
      </div>
    </div>
  );
}
