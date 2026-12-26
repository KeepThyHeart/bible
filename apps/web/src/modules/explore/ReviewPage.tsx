import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { appRegistry } from '../../host/appHost';
import { getLocalizedBookName } from '../../utils/bookNames';
import { ActivityPlayer } from './ActivityPlayer';
import type { ActivityResult } from './ActivityPlayer';
import { AwardScreen } from './AwardScreen';
import { Crumbs } from './Crumbs';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { PageNotFound } from './SectionPage';
import { useController } from './useController';

export interface ReviewPageProps {
  ctl: Explore.ExploreController;
  nav: ExploreNav;
  badgeKey: string;
  level: number;
}

type Outcome = { result: Explore.ReviewResult; award: Explore.AwardRow | null };

export function ReviewPage(props: ReviewPageProps) {
  const { t } = useTranslation();
  useController(props.ctl);
  if (!props.ctl.badge(props.badgeKey)) return <PageNotFound nav={props.nav} text={t('explore.section.notFound')} />;
  return <ReviewBody key={`${props.badgeKey}/${props.level}`} {...props} />;
}

function ReviewBody({ ctl, nav, badgeKey, level }: ReviewPageProps) {
  const { t } = useTranslation();
  const badge = ctl.badge(badgeKey)!;
  const badgeName = Explore.badgeTitle(badge, getLocalizedBookName);

  // One session per attempt, kept in a ref: leaving the page just drops it (nothing was stored).
  const sessionRef = useRef<Explore.ReviewSession | null | undefined>(undefined);
  if (sessionRef.current === undefined) sessionRef.current = ctl.startReview(badgeKey, level as Explore.LevelNo);
  const session = sessionRef.current;
  const [round, setRound] = useState(0);
  const [i, setI] = useState(0);
  const [gen, setGen] = useState<Explore.GenResult | null>(null);
  const [answered, setAnswered] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [finishFailed, setFinishFailed] = useState(false);
  const moved = useRef(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);

  const total = session?.total ?? 0;
  const asking = !!session && !outcome && !finishing && i < total;

  useEffect(() => {
    if (!session || !asking) return undefined;
    let live = true;
    setGen(null);
    setAnswered(false);
    session.question(i).then(
      (r) => { if (live) setGen(r); },
      () => { if (live) setGen({ ok: false, reason: 'missing-text' }); },
    );
    return () => { live = false; };
  }, [session, i, round, asking]);

  const busy = asking && !!gen && gen.ok;
  useEffect(() => { appRegistry.setBusy('explore', busy); }, [busy]);
  useEffect(() => () => appRegistry.setBusy('explore', false), []);

  useEffect(() => { if (outcome) resultHeading.current?.focus({ preventScroll: true }); }, [outcome]);

  const crumbs = [
    { label: t('explore.crumbs.home'), route: routeTo.home() },
    { label: badgeName, route: routeTo.badge(badgeKey) },
    { label: t('explore.review.title') },
  ];

  if (!session) {
    return (
      <div class="explore-section">
        <Crumbs items={crumbs} nav={nav} />
        <p role="status" class="explore-section__note">{t('explore.review.notReady')}</p>
        <div class="explore-section__row">
          <button type="button" class="kth-btn kth-btn--primary" onClick={() => nav.go(routeTo.badge(badgeKey))}>{t('explore.review.toBadge', { badge: badgeName })}</button>
        </div>
      </div>
    );
  }

  const finish = () => {
    setFinishing(true);
    setFinishFailed(false);
    session.finish().then(
      (o) => { setOutcome(o); setFinishing(false); },
      () => { setFinishing(false); setFinishFailed(true); },
    );
  };

  const advance = () => {
    moved.current = true;
    if (i + 1 >= total) { finish(); return; }
    setI(i + 1);
  };

  const again = () => {
    sessionRef.current = ctl.startReview(badgeKey, level as Explore.LevelNo);
    moved.current = false;
    setOutcome(null);
    setFinishFailed(false);
    setGen(null);
    setI(0);
    setRound((n) => n + 1);
  };

  /** A question that could not be made: Retry builds one for the same slot again. */
  const retryQuestion = () => {
    const pick = session.plan.picks[i]!;
    const def = badge.def.sections.find((s) => s.key === pick.section)?.activities.find((a) => a.kind === pick.kind) ?? pick.kind;
    setGen(null);
    ctl.makeItem(badgeKey, pick.section, def).then((r) => setGen(r), () => setGen({ ok: false, reason: 'missing-text' }));
  };
  const skipQuestion = () => { session.answer(i, false); advance(); };

  const onDone = (r: ActivityResult) => {
    session.answer(i, r.rightFirstTry);
    setAnswered(true);
  };

  if (outcome) {
    const { result } = outcome;
    if (outcome.award && result.passed) {
      return (
        <div class="explore-section">
          <Crumbs items={crumbs} nav={nav} focusKey="award" />
          <AwardScreen ctl={ctl} nav={nav} badgeKey={badgeKey} level={level} score={result.score} questions={result.questions} />
        </div>
      );
    }
    return (
      <div class="explore-section">
        <Crumbs items={crumbs} nav={nav} focusKey="failed" />
        <div class="explore-section__card">
          <h2 class="explore-section__done-title" tabIndex={-1} ref={resultHeading}>{t('explore.review.notYet')}</h2>
          <p role="status">{t('explore.review.score', { score: result.score, questions: result.questions, pass: result.pass })}</p>
          {result.missedSections.length > 0 && (
            <>
              <p>{t('explore.review.missed')}</p>
              <ul class="explore-missed">
                {result.missedSections.map((k) => {
                  const s = badge.def.sections.find((x) => x.key === k);
                  return s ? (
                    <li key={k}>
                      <button type="button" class="kth-btn explore-missed__link" onClick={() => nav.go(routeTo.section(badgeKey, k))}>{Explore.sectionTitle(badge, s, getLocalizedBookName)}</button>
                    </li>
                  ) : null;
                })}
              </ul>
            </>
          )}
          <div class="explore-section__row">
            <button type="button" class="kth-btn kth-btn--primary" onClick={again}>{t('explore.review.tryAgain')}</button>
            <button type="button" class="kth-btn" onClick={() => nav.go(routeTo.badge(badgeKey))}>{t('explore.review.toBadge', { badge: badgeName })}</button>
          </div>
        </div>
      </div>
    );
  }

  let body;
  if (finishing) body = <p role="status" class="explore-section__note">{t('explore.review.finishing')}</p>;
  else if (finishFailed) {
    body = (
      <div>
        <p role="alert">{t('explore.review.finishFailed')}</p>
        <div class="explore-section__row"><button type="button" class="kth-btn kth-btn--primary" onClick={finish}>{t('explore.section.retry')}</button></div>
      </div>
    );
  } else if (!gen) body = <p role="status" class="explore-section__note">{t('explore.section.loading')}</p>;
  else if (!gen.ok) {
    body = (
      <div>
        <p role="alert">{t('explore.review.noQuestion')}</p>
        <div class="explore-section__row">
          <button type="button" class="kth-btn kth-btn--primary" onClick={retryQuestion}>{t('explore.section.retry')}</button>
          <button type="button" class="kth-btn" onClick={skipQuestion}>{t('explore.review.skip')}</button>
        </div>
      </div>
    );
  } else {
    body = <ActivityPlayer key={`${round}:${i}:${gen.item.key}`} item={gen.item} onDone={onDone} onNext={advance} focusPrompt={moved.current} showScope={false} />;
  }

  return (
    <div class="explore-section">
      <Crumbs items={crumbs} nav={nav} />
      <p class="explore-section__label" role="status">{t('explore.review.question', { n: Math.min(i + 1, total), total })}</p>
      <div class="explore-steps" role="img" aria-label={t('explore.section.step', { n: Math.min(i + 1, total), total })}>
        {Array.from({ length: total }, (_, k) => (
          <i key={k} class={`explore-steps__seg${k < i || (k === i && answered) ? ' explore-steps__seg--done' : k === i ? ' explore-steps__seg--current' : ''}`} />
        ))}
      </div>
      <div class="explore-section__card">{body}</div>
    </div>
  );
}
