import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { ProgressBar } from '@bible/ui';
import { getLocalizedBookName } from '../../utils/bookNames';
import { Patch } from './Patch';
import { VersionPicker } from './VersionPicker';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { useController } from './useController';

export interface HomePageProps { ctl: Explore.ExploreController; nav: ExploreNav }

const NOTICE_MS = 8000;

export function HomePage({ ctl, nav }: HomePageProps) {
  const { t } = useTranslation();
  useController(ctl);
  const h1 = useRef<HTMLHeadingElement>(null);
  const [notice, setNotice] = useState<{ name: string; key: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { h1.current?.focus({ preventScroll: true }); return () => clearTimeout(timer.current); }, []);

  const { lists, byKey } = ctl.home();
  const nameOf = (b: Explore.ExploreBadge) => Explore.badgeTitle(b, getLocalizedBookName);
  const levelWords = (level: number) => t(level >= 3 ? 'explore.home.levelBoth' : level === 2 ? 'explore.home.levelSilver' : 'explore.home.levelPatch');

  const clearNotice = () => { clearTimeout(timer.current); setNotice(null); };
  const stop = (b: Explore.ExploreBadge) => {
    void ctl.stop(b.def.key);
    clearTimeout(timer.current);
    setNotice({ name: nameOf(b), key: b.def.key });
    timer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };
  const workOn = (key: string) => { clearNotice(); void ctl.workOn(key); };
  const open = (key: string) => nav.go(routeTo.badge(key));

  const workingOn = lists.workingOn.map((d) => byKey.get(d.key)).filter((b): b is Explore.ExploreBadge => !!b);
  const earned = lists.earned.map((d) => byKey.get(d.key)).filter((b): b is Explore.ExploreBadge => !!b);
  const available = lists.available.map((d) => byKey.get(d.key)).filter((b): b is Explore.ExploreBadge => !!b);
  const workingKeys = new Set(workingOn.map((b) => b.def.key));

  const progressText = (done: number, total: number, inProgress: number) => (inProgress > 0
    ? t('explore.home.progressActive', { done, total, inProgress })
    : t('explore.home.progress', { done, total }));

  const card = (b: Explore.ExploreBadge) => {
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
            <button type="button" class="kth-btn kth-btn--ghost explore-btn" onClick={() => workOn(notice.key)}>{t('explore.home.undo')}</button>
          </>
        ) : null}
      </p>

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
              return <li key={b.def.key} class="explore-pc">{patchButton(b, level, levelWords(level))}{left ? workButton(b) : null}</li>;
            })}
          </ul>
        ) : <p class="explore-muted">{t('explore.home.earnedEmpty')}</p>}
      </section>

      <section class="explore-sec-list" aria-labelledby="explore-h-available">
        <h2 id="explore-h-available" class="explore-h2">{t('explore.home.available')}</h2>
        {available.length > 0 ? (
          <ul class="explore-felt">
            {available.map((b) => {
              const c = Explore.badgeCard(b.def, ctl.progress);
              const sub = c.done > 0 || c.inProgress > 0 ? progressText(c.done, c.total, c.inProgress) : '';
              return <li key={b.def.key} class="explore-pc">{patchButton(b, 0, sub)}{workButton(b)}</li>;
            })}
          </ul>
        ) : <p class="explore-muted">{t('explore.home.availableEmpty')}</p>}
      </section>
    </div>
  );
}
