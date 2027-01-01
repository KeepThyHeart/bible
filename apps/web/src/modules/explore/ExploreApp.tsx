import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { loadNamespace } from '../../i18n';
import { appRegistry } from '../../host/appHost';
import './explore.scss';
import { AboutSection } from './AboutSection';
import { BadgePage } from './BadgePage';
import { HomePage } from './HomePage';
import { ReviewPage } from './ReviewPage';
import { SectionPage } from './SectionPage';
import { DueReviewsPage } from './DueReviewsPage';
import { SectionReviewPage } from './SectionReviewPage';
import { StagePage } from './StagePage';
import { StepPage } from './StepPage';
import { TestingBar } from './TestingBar';
import { TestingPage } from './TestingPage';
import { exploreSeedFromUrl, getExploreController } from './exploreService';
import { createExploreNav, routeFromHash } from './exploreNav';
import { parentRoute, parseRoute, routeTo } from './routes';
import type { ExploreRoute } from './routes';
import { useController } from './useController';

/** The control that opened each route, so going back puts focus on it again (not on the heading). */
const openedBy = new Map<string, string>();
function rememberFocus(route: string): void {
  const el = ((window.event?.target as Element | null | undefined)?.closest?.('[data-fk]')) ?? document.activeElement?.closest?.('[data-fk]');
  const fk = el?.getAttribute('data-fk');
  if (fk) openedBy.set(route, fk);
}

/**
 * The Explore app (`#/@explore`): home, badge page, section, About and the final review, all inside one
 * app. The route is part of the URL so System Back closes About, then goes up a level, then leaves Explore.
 */
export function ExploreApp() {
  const { t, i18n } = useTranslation();
  const ctl = useMemo(() => getExploreController(), []);
  useController(ctl);
  const [route, setRoute] = useState<string>(() => routeFromHash() ?? '');
  const [ready, setReady] = useState(false);

  // Own catalog first (and the quiz one for the shared question wording).
  useEffect(() => {
    let live = true;
    void Promise.all([loadNamespace('explore'), loadNamespace('quiz')]).then(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, [i18n.language]);

  const load = useCallback(() => { void ctl.load(i18n.language || 'en'); }, [ctl, i18n.language]);
  useEffect(() => { load(); }, [load]);

  const nav = useMemo(() => createExploreNav({
    setRoute,
    beforeGo(here, r, up) {
      rememberFocus(here);
      if (!up) openedBy.delete(r); // a fresh visit to a page: its heading takes focus, not an old card
    },
  }), []);

  // Follow the URL while Explore owns the hash.
  useEffect(() => {
    const sync = () => { nav.onHistory(); const r = routeFromHash(); if (r !== null) setRoute(r); };
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => { window.removeEventListener('popstate', sync); window.removeEventListener('hashchange', sync); nav.dispose(); };
  }, [nav]);

  // Coming back to a page: focus the card that was opened from it (the page heading took focus first).
  useEffect(() => {
    const fk = openedBy.get(route);
    if (!fk || !ready) return undefined;
    const id = window.setTimeout(() => {
      // A step just finished: its result on top of the page has the focus.
      if (document.querySelector('[data-step-end]')) { openedBy.delete(route); return; }
      const el = document.querySelector<HTMLElement>(`[data-fk="${CSS.escape(fk)}"]`);
      if (el) { el.focus({ preventScroll: false }); openedBy.delete(route); }
    }, 60);
    return () => window.clearTimeout(id);
  }, [route, ready, ctl.badges.length]);

  // The app is "busy" away from home, which keeps it mounted when the user opens a passage in the Bible.
  const parsed: ExploreRoute = parseRoute(route);
  useEffect(() => {
    appRegistry.setBusy('explore', parsed.page !== 'home');
    return () => appRegistry.setBusy('explore', false);
  }, [parsed.page]);

  if (!ready || ctl.state === 'idle' || (ctl.state === 'loading' && ctl.badges.length === 0)) {
    return <div class="explore-app explore-app--message" role="status">{t('explore.loading')}</div>;
  }
  if (ctl.state === 'error') {
    return (
      <div class="explore-app explore-app--message" role="alert">
        <p>{t('explore.loadError')}</p>
        <button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={load}>{t('explore.retry')}</button>
      </div>
    );
  }
  if (ctl.badges.length === 0) {
    return <div class="explore-app explore-app--message" role="status"><p>{t('explore.noBadges')}</p></div>;
  }

  const about = parsed.page === 'section' ? parsed.about === true ? parsed.section : null : parsed.page === 'badge' ? parsed.about ?? null : null;
  const closeAbout = () => nav.back();
  // The page underneath an About dialog stays on screen.
  return (
    <div class="explore-app" data-seed={exploreSeedFromUrl() ?? undefined}>
      {parsed.page === 'home' && <HomePage ctl={ctl} nav={nav} />}
      {parsed.page === 'badge' && <BadgePage ctl={ctl} nav={nav} badgeKey={parsed.badge} />}
      {parsed.page === 'section' && <SectionPage ctl={ctl} nav={nav} badgeKey={parsed.badge} sectionKey={parsed.section} />}
      {parsed.page === 'review' && <ReviewPage ctl={ctl} nav={nav} badgeKey={parsed.badge} level={parsed.level} />}
      {parsed.page === 'step' && <StepPage ctl={ctl} nav={nav} badgeKey={parsed.badge} sectionKey={parsed.section} stepKey={parsed.step} mode={parsed.mode} />}
      {parsed.page === 'sectionReview' && <SectionReviewPage ctl={ctl} nav={nav} badgeKey={parsed.badge} sectionKey={parsed.section} />}
      {parsed.page === 'dueReviews' && <DueReviewsPage ctl={ctl} nav={nav} />}
      {parsed.page === 'stage' && <StagePage ctl={ctl} nav={nav} badgeKey={parsed.badge} level={parsed.level} stage={parsed.stage} practise={parsed.practise} />}
      {parsed.page === 'testing' && <TestingPage ctl={ctl} nav={nav} keyText={parsed.key} />}
      <TestingBar ctl={ctl} nav={nav} showLeftover={parsed.page === 'home' || parsed.page === 'testing'} />
      {about && (parsed.page === 'badge' || parsed.page === 'section') && (
        <AboutSection ctl={ctl} nav={nav} badgeKey={parsed.badge} sectionKey={about} fromBadge={parsed.page === 'badge'} onClose={closeAbout} />
      )}
    </div>
  );
}

export { parentRoute, routeTo };
