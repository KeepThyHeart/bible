import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { appRegistry, backToStudy, isAppActive } from '../../host/appHost';
import { setStudyOwnsHash } from '../../host/hashGate';
import { leaveEntryForReader } from '../../host/returnToApp';
import { setReturnNote } from '../../host/returnTo';
import i18n from 'i18next';
import { bibleStore } from '../../stores/bibleStore';
import { getLocalizedBookName } from '../../utils/bookNames';
import { ActivityPlayer } from './ActivityPlayer';
import { Crumbs } from './Crumbs';
import { routeTo } from './routes';
import { SectionSteps } from './SectionSteps';
import type { ExploreNav } from './routes';
import { useController } from './useController';
import { VersionPicker } from './VersionPicker';

export interface SectionPageProps {
  ctl: Explore.ExploreController;
  nav: ExploreNav;
  badgeKey: string;
  sectionKey: string;
}

/** A short "not found" message with a link home (badge or section ids that do not exist). */
export function PageNotFound({ nav, text }: { nav: ExploreNav; text: string }) {
  const { t } = useTranslation();
  return (
    <div class="explore-section explore-section--message">
      <p role="status">{text}</p>
      <button type="button" class="kth-btn" onClick={() => nav.go(routeTo.home())}>{t('explore.notFound.home')}</button>
    </div>
  );
}

type Stage = 'warm' | number | 'done' | 'none';
type Gen = Explore.GenResult | null;

/** Open the section's suggested reading in the Bible, then go back to Study. Advice only: nothing is tracked. */
export function openReadingInBible(section: { reading?: Array<{ start: number; end: number }>; ranges: Array<{ start: number; end: number }> }, back?: { title: string }): void {
  const r = (section.reading && section.reading.length ? section.reading : section.ranges)[0];
  if (!r) return;
  const at = (id: number) => ({ book: Math.floor(id / 1_000_000), chapter: Math.floor((id % 1_000_000) / 1000), verse: id % 1000 });
  const s = at(r.start);
  const e = at(r.end);
  // The way back: a note for the reader's return bar, and a second history entry so the browser's Back lands on
  // this page (the hand-over to the reader rewrites the top entry's URL, not the one below it).
  const here = window.location.hash.replace(/^#\/@explore\/?/, '');
  if (back && /^#\/@explore/.test(window.location.hash)) {
    const entry = leaveEntryForReader();
    setReturnNote({ appId: 'explore', route: here, label: `${i18n.t('explore.notFound.home')}: ${back.title}`, at: { book: s.book, chapter: s.chapter }, ...(entry ? { entry } : {}) });
  }
  const sameChapter = s.book === e.book && s.chapter === e.chapter;
  const to = () => Promise.resolve(bibleStore.navigateToPreview(s.book, s.chapter, s.verse, sameChapter && r.end !== r.start ? r.end : undefined));
  // The reader boots on its first visit (a reload or link that opened Explore first) and can land on its own
  // opening chapter after the first move: look once it is on screen and move again if it is elsewhere.
  const there = () => new RegExp(`/${s.book}/${s.chapter}(/|$)`).test(window.location.hash);
  void to()
    .catch(() => undefined)
    .then(() => backToStudy())
    .then(() => new Promise<void>((res) => setTimeout(res, 400)))
    .then(() => {
      // Only while the reader is still the app on screen (the person may already have gone back).
      if (there() || !isAppActive('study')) return undefined;
      // Without a new history entry: the reader writes its URL itself once it owns it again.
      setStudyOwnsHash(false);
      return to().finally(() => {
        if (!isAppActive('study')) return;
        setStudyOwnsHash(true);
        bibleStore.updateHash(true, false, r.start);
      });
    })
    .catch(() => undefined);
}

export function SectionPage(props: SectionPageProps) {
  const { ctl, nav, badgeKey, sectionKey } = props;
  const { t } = useTranslation();
  useController(ctl);
  const badge = ctl.badge(badgeKey);
  const section = badge?.def.sections.find((s) => s.key === sectionKey);
  if (!badge || !section) return <PageNotFound nav={nav} text={t('explore.section.notFound')} />;
  if (section.steps?.length) {
    return <SectionSteps key={`${badgeKey}/${sectionKey}`} ctl={ctl} nav={nav} badgeKey={badgeKey} sectionKey={sectionKey} onOpenBible={(ranges) => openReadingInBible(ranges?.length ? { ranges } : section, { title: Explore.sectionTitle(badge, section, getLocalizedBookName) })} />;
  }
  // A module without steps keeps the old activity flow.
  return <SectionBody key={`${badgeKey}/${sectionKey}`} {...props} />;
}

function SectionBody({ ctl, nav, badgeKey, sectionKey }: SectionPageProps) {
  const { t } = useTranslation();
  useController(ctl);
  const badge = ctl.badge(badgeKey)!;
  const section = badge.def.sections.find((s) => s.key === sectionKey)!;
  const translation = ctl.translation();
  const flow = ctl.sectionFlow(badgeKey, sectionKey)!;
  const activities = flow.activities;
  const bookName = getLocalizedBookName;
  const badgeName = Explore.badgeTitle(badge, bookName);
  const title = Explore.sectionTitle(badge, section, bookName);

  // Where to start is decided once, when the page opens: later progress never moves the user.
  const [init] = useState(() => {
    const st = ctl.sectionState(badgeKey, section);
    const allDone = flow.firstOpen >= activities.length;
    return { idx: allDone ? 0 : flow.firstOpen, warm: !flow.unplayable && flow.finished.length === 0 && st.state === 'notStarted' };
  });
  const [stage, setStage] = useState<Stage>(init.warm ? 'warm' : init.idx);
  const [warm, setWarm] = useState<{ item: Explore.ExploreItem } | null>(null);
  const [gen, setGen] = useState<Gen>(null);
  const [attempt, setAttempt] = useState(0);
  const [itemDone, setItemDone] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const moved = useRef(false);
  const recent = useRef(new Set<string>());
  // Activities this Bible version cannot make: skipped (never stored as finished); the others finish the section.
  const skipped = useRef(new Set<string>());
  const played = useRef(false);

  const finalize = () => {
    if (skipped.current.size === 0) { setStage('done'); return; }
    if (!played.current && flow.finished.length === 0) { setStage('none'); return; } // nothing playable at all
    ctl.completeSection(badgeKey, sectionKey).then(() => setStage('done'), () => { setSaveFailed(true); setStage('done'); });
  };
  const stepFrom = (n: number) => { if (n + 1 >= activities.length) finalize(); else setStage(n + 1); };

  // A different Bible version may have the passage: start again from the first open activity.
  useEffect(() => {
    if (stage === 'none') { skipped.current = new Set(); setStage(init.idx); }
  }, [translation]);

  const currentActivity = typeof stage === 'number' ? activities[stage] : undefined;
  const activityKey = currentActivity?.key;

  // The warm-up: one question about an earlier elective; not counted, not stored. None available: start at once.
  useEffect(() => {
    if (stage !== 'warm') return undefined;
    let live = true;
    setWarm(null);
    ctl.warmUp(badgeKey, sectionKey).then(
      (w) => { if (!live) return; if (w) setWarm({ item: w.item }); else setStage(init.idx); },
      () => { if (live) setStage(init.idx); },
    );
    return () => { live = false; };
  }, [stage === 'warm', translation, badgeKey, sectionKey]);

  // The activity's question. A new Bible version (or Retry, or "Try another") rebuilds the current question only.
  useEffect(() => {
    if (typeof stage !== 'number' || !activityKey) return undefined;
    let live = true;
    setGen(null);
    setItemDone(false);
    ctl.makeItem(badgeKey, sectionKey, activityKey, recent.current).then(
      (r) => {
        if (!live) return;
        if (!r.ok && Explore.isUnplayable(r.reason)) { skipped.current.add(activityKey); stepFrom(stage as number); return; }
        if (r.ok) recent.current.add(r.item.key);
        setGen(r);
      },
      () => { if (live) setGen({ ok: false, reason: 'error' }); },
    );
    return () => { live = false; };
  }, [stage, activityKey, attempt, translation, badgeKey, sectionKey]);

  // Busy while a question is on screen, so the app stays mounted.
  const busy = (typeof stage === 'number' && !!gen && gen.ok) || (stage === 'warm' && !!warm);
  useEffect(() => { appRegistry.setBusy('explore', busy); }, [busy]);
  useEffect(() => () => appRegistry.setBusy('explore', false), []);

  const advance = () => {
    moved.current = true;
    recent.current = new Set();
    setAttempt(0);
    if (stage === 'warm') { setStage(init.idx); return; }
    stepFrom(stage as number);
  };

  const onDone = () => {
    if (typeof stage !== 'number' || !activityKey) return;
    setItemDone(true);
    played.current = true;
    setSaveFailed(false);
    ctl.finishActivity(badgeKey, sectionKey, activityKey).catch(() => setSaveFailed(true));
  };

  const crumbs = [
    { label: t('explore.crumbs.home'), route: routeTo.home() },
    { label: badgeName, route: routeTo.badge(badgeKey) },
    { label: title },
  ];

  if (flow.unplayable) {
    return (
      <div class="explore-section">
        <Crumbs items={crumbs} nav={nav} />
        <p class="explore-section__note" role="status">{t('explore.section.needsNewer')}</p>
      </div>
    );
  }

  if (stage === 'done') {
    const state = ctl.sectionState(badgeKey, section).state;
    const complete = state === 'done';
    const sum = Explore.summarize(badge.def, ctl.progress);
    const act = ctl.action(badgeKey);
    const nextKey = [act?.primary, act?.secondary].find((a) => a && (a.type === 'next' || a.type === 'continue') && a.section && a.section !== sectionKey)?.section;
    const nextSec = nextKey ? badge.def.sections.find((s) => s.key === nextKey) : undefined;
    const level = ctl.reviewReady(badgeKey);
    return (
      <div class="explore-section">
        <Crumbs items={crumbs} nav={nav} focusKey={`${sectionKey}/done`} />
        <div class="explore-section__done" role="status">
          <h2 class="explore-section__done-title">{complete ? t('explore.section.done', { title }) : t('explore.section.doneForNow', { title })}</h2>
          {skipped.current.size > 0 && <p>{t('explore.section.skippedNote', { count: skipped.current.size })}</p>}
          {!complete && <p>{t('explore.section.skippedSome')}</p>}
          <p>{t('explore.section.progress', { done: sum.electivesDone, total: sum.electivesTotal })}</p>
          {level !== null && <p>{t('explore.section.reviewReady')}</p>}
        </div>
        {saveFailed && <p role="alert" class="explore-section__error">{t('explore.section.saveFailed')} <button type="button" class="kth-btn" onClick={() => { setSaveFailed(false); ctl.finishActivity(badgeKey, sectionKey, activityKey!).catch(() => setSaveFailed(true)); }}>{t('explore.retry')}</button></p>}
        <div class="explore-section__row">
          <button type="button" class="kth-btn kth-btn--primary" onClick={() => nav.go(routeTo.badge(badgeKey))}>{t('explore.section.backTo', { badge: badgeName })}</button>
          {nextSec && <button type="button" class="kth-btn" onClick={() => nav.go(routeTo.section(badgeKey, nextSec.key))}>{t('explore.section.next', { title: Explore.sectionTitle(badge, nextSec, bookName) })}</button>}
          {level !== null && <button type="button" class="kth-btn" onClick={() => nav.go(routeTo.review(badgeKey, level))}>{t('explore.section.startReview')}</button>}
        </div>
      </div>
    );
  }

  const stepNo = typeof stage === 'number' ? stage + 1 : 1;
  let body;
  if (stage === 'warm') {
    body = !warm ? <p role="status" class="explore-section__note">{t('explore.section.loading')}</p> : (
      <div class="explore-section__question">
        <p class="explore-section__label">{t('explore.section.warmUp')}</p>
        <ActivityPlayer key="warm" item={warm.item} onDone={() => undefined} onNext={advance} />
      </div>
    );
  } else if (stage === 'none') {
    body = (
      <div class="explore-section__missing">
        <p role="alert">{t('explore.section.missingText')}</p>
        <p class="explore-section__note">{t('explore.section.missingPick')}</p>
      </div>
    );
  } else if (!gen) {
    body = <p role="status" class="explore-section__note">{t('explore.section.loading')}</p>;
  } else if (!gen.ok) {
    // Only a temporary failure reaches here (a network error): ask again. Not a reason to skip anything.
    body = (
      <div class="explore-section__missing">
        <p role="alert">{t('explore.section.loadError')}</p>
        <div class="explore-section__row">
          <button type="button" class="kth-btn kth-btn--primary" onClick={() => setAttempt((n) => n + 1)}>{t('explore.section.retry')}</button>
        </div>
      </div>
    );
  } else {
    body = (
      <ActivityPlayer
        key={`${stage}:${attempt}:${gen.item.key}`} item={gen.item} retryable
        onRetry={() => { moved.current = true; setAttempt((n) => n + 1); }}
        onDone={onDone} onNext={advance} focusPrompt={moved.current}
      />
    );
  }

  return (
    <div class="explore-section">
      <div class="explore-top">
        <Crumbs items={crumbs} nav={nav} />
        <VersionPicker ctl={ctl} />
      </div>
      <div class="explore-steps" role="img" aria-label={t('explore.section.step', { n: stepNo, total: activities.length })}>
        {activities.map((a, i) => {
          const finished = typeof stage === 'number' && (i < stage || (i === stage && itemDone));
          const current = typeof stage === 'number' && i === stage && !itemDone;
          return <i key={a.key} class={`explore-steps__seg${finished ? ' explore-steps__seg--done' : current ? ' explore-steps__seg--current' : ''}`} />;
        })}
      </div>
      <div class="explore-advice">
        <span class="explore-advice__text"><b>{t('explore.section.suggestedReading')}</b> {Explore.readingRef(section, bookName)}</span>
        <button type="button" class="kth-btn" onClick={() => openReadingInBible(section, { title })}>{t('explore.section.openInBible')}</button>
        <button type="button" class="kth-btn" data-fk="about" onClick={() => nav.go(routeTo.aboutOnSection(badgeKey, sectionKey))}>{t('explore.section.about')}</button>
      </div>
      {saveFailed && <p role="alert" class="explore-section__error">{t('explore.section.saveFailed')} <button type="button" class="kth-btn" onClick={() => { setSaveFailed(false); ctl.finishActivity(badgeKey, sectionKey, activityKey!).catch(() => setSaveFailed(true)); }}>{t('explore.retry')}</button></p>}
      <div class="explore-section__card">{body}</div>
    </div>
  );
}
